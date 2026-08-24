/**
 * Pure resolver: turns a parsed `StackSpec` plus a catalog of
 * `ProviderDescriptor`s and `Binding`s into a deployment-neutral
 * `ResolvedStack`.
 *
 * This function is pure domain logic (Architecture Principle 4): no Node
 * built-ins, no CLI frameworks, no I/O. Every reference in the specification
 * must resolve against the catalog; unmatched references and unsatisfied
 * capability requirements are hard errors with stable diagnostics reported
 * before any artifact concept exists (Architecture Principle 15 / AD-022).
 * Silent partial success is prohibited.
 *
 * Conflict semantics (Principle 15 / AD-022):
 * - A binding of a *selected* provider whose target capability is supplied by
 *   no selected provider is an unresolved conflict: it is recorded in
 *   `unresolvedConflicts` with the stable `KL-RES-004` code and never chosen.
 *   The application shell turns a non-empty conflict list into a typed failure
 *   before any write; the resolver itself stays informative and pure.
 * - A binding of an *unselected* provider is not applicable and produces
 *   neither conflicts nor warnings.
 * - Per ADR-0004, a self-binding dropped because an external binding targets
 *   the same capability is *resolved*, not a warning or conflict.
 *
 * Diagnostic codes follow a stable `KL-RES-###` convention so fixtures and
 * golden tests can assert exact error identity across releases:
 * - KL-RES-001 unknown provider reference (`UnknownProviderReferenceError`)
 * - KL-RES-002 unsatisfied capability requirement (`UnsatisfiedCapabilityError`)
 * - KL-RES-003 unknown model provider (`UnknownModelProviderError`)
 * - KL-RES-004 unresolvable binding target (`unresolvedConflicts` entries)
 * - KL-RES-005 unknown transitive dependency reference
 * - KL-RES-006 provider kind does not match its selected specification slot
 * - KL-RES-007 selected memory/interface provider has no applicable binding
 * - KL-RES-008 transitive dependency requirement is unsatisfied
 * - KL-RES-009 selected model provider does not provide model access
 */
import { Result } from "effect";
import type { Binding } from "#schema/binding.ts";
import type { ProviderDescriptor } from "#schema/provider.ts";
import type { Capability, EnvironmentVariableName, ProviderId } from "#schema/primitives.ts";
import type { ChosenBinding, ResolvedStack } from "#schema/resolved-stack.ts";
import type { StackSpec } from "#schema/stack-spec.ts";

/** Stable code recorded on every entry in `ResolvedStack.unresolvedConflicts`. */
export const UNRESOLVED_BINDING_CONFLICT_CODE = "KL-RES-004";

const MODEL_ACCESS_CAPABILITY = "model-access" as Capability;

/** Stable code identifying a resolution failure class thrown by the resolver. */
export type ResolutionErrorCode =
  | "KL-RES-001"
  | "KL-RES-002"
  | "KL-RES-003"
  | "KL-RES-005"
  | "KL-RES-006"
  | "KL-RES-007"
  | "KL-RES-008"
  | "KL-RES-009";

interface ResolutionErrorBase {
  readonly code: ResolutionErrorCode;
  /** Human-readable message carrying the offending path and identifier. */
  readonly message: string;
  /** Field path inside the specification that caused the failure. */
  readonly path: string;
}

/** The specification references a provider id absent from the catalog. */
export interface UnknownProviderReferenceError extends ResolutionErrorBase {
  readonly _tag: "UnknownProviderReference";
  readonly code: "KL-RES-001";
  readonly providerId: ProviderId;
}

/**
 * A selected provider requires a capability that no other selected provider
 * supplies (capability-level binding match per the PRD's Binding semantics).
 */
export interface UnsatisfiedCapabilityError extends ResolutionErrorBase {
  readonly _tag: "UnsatisfiedCapability";
  readonly code: "KL-RES-002";
  readonly providerId: ProviderId;
  readonly capability: Capability;
}

/**
 * `spec.model.provider` references a provider id absent from the catalog.
 * Model providers must be curated like every other reference (fail-loud).
 */
export interface UnknownModelProviderError extends ResolutionErrorBase {
  readonly _tag: "UnknownModelProvider";
  readonly code: "KL-RES-003";
  readonly providerId: ProviderId;
}

/** `spec.model.provider` exists but is not a model-access provider. */
export interface ModelCapabilityMissingError extends ResolutionErrorBase {
  readonly _tag: "ModelCapabilityMissing";
  readonly code: "KL-RES-009";
  readonly providerId: ProviderId;
  readonly capability: "model-access";
}

/** A dependency contribution references a provider id absent from the catalog. */
export interface UnknownDependencyReferenceError extends ResolutionErrorBase {
  readonly _tag: "UnknownDependencyReference";
  readonly code: "KL-RES-005";
  readonly providerId: ProviderId;
  /** Binding id that contributed the unresolvable dependency reference. */
  readonly sourceBindingId: string;
}

/** A provider was selected for a specification slot with the wrong catalog kind. */
export interface ProviderRoleMismatchError extends ResolutionErrorBase {
  readonly _tag: "ProviderRoleMismatch";
  readonly code: "KL-RES-006";
  readonly providerId: ProviderId;
  readonly slot: ProviderSelectionSlot;
  readonly expectedKind: "runtime" | "service" | "integration";
  readonly actualKind: ProviderDescriptor["kind"];
}

/** A selected memory/interface provider has no binding into the chosen runtime. */
export interface ProviderBindingUnavailableError extends ResolutionErrorBase {
  readonly _tag: "ProviderBindingUnavailable";
  readonly code: "KL-RES-007";
  readonly providerId: ProviderId;
  readonly slot: Exclude<ProviderSelectionSlot, "runtime">;
  readonly runtimeProvider: ProviderId;
}

/** A provider discovered through a binding requires an unavailable capability. */
export interface UnsatisfiedDependencyCapabilityError extends ResolutionErrorBase {
  readonly _tag: "UnsatisfiedDependencyCapability";
  readonly code: "KL-RES-008";
  readonly providerId: ProviderId;
  readonly capability: Capability;
  readonly sourceBindingId: string;
}

/** All typed resolution failures. */
export type ResolutionError =
  | UnknownProviderReferenceError
  | UnsatisfiedCapabilityError
  | UnknownModelProviderError
  | ModelCapabilityMissingError
  | UnknownDependencyReferenceError
  | ProviderRoleMismatchError
  | ProviderBindingUnavailableError
  | UnsatisfiedDependencyCapabilityError;

export type ProviderSelectionSlot = "runtime" | "memory" | "interface";

interface RequestedProviderReference {
  readonly path: string;
  readonly providerId: ProviderId;
  readonly slot: ProviderSelectionSlot;
}

/** The provider references the resolver resolves, in deterministic order. */
const requestedReferences = (spec: StackSpec): Array<RequestedProviderReference> => {
  const references: Array<RequestedProviderReference> = [
    { path: "spec.runtime.provider", providerId: spec.spec.runtime.provider, slot: "runtime" },
  ];
  if (spec.spec.memory !== undefined) {
    references.push({
      path: "spec.memory.provider",
      providerId: spec.spec.memory.provider,
      slot: "memory",
    });
  }
  spec.spec.interfaces.forEach((selection, index) => {
    references.push({
      path: `spec.interfaces[${index}].provider`,
      providerId: selection.provider,
      slot: "interface",
    });
  });
  return references;
};

/**
 * Result of binding selection: the bindings chosen per ADR-0004 precedence,
 * plus the bindings of selected providers whose target capability no selected
 * provider supplies (recorded as unresolved conflicts, never chosen).
 */
interface BindingSelection {
  readonly chosen: Array<ChosenBinding>;
  readonly dangling: Array<DanglingBinding>;
}

/** A selected provider's binding whose target capability nobody supplies. */
interface DanglingBinding {
  readonly integration: ProviderId;
  readonly targetCapability: Capability;
  readonly bindingId: string;
}

/**
 * Select the bindings that apply to the selected providers, deterministically.
 *
 * A binding qualifies when its provider is selected and its target capability
 * is supplied by a selected provider. Multiple integrations may bind the same
 * runtime capability (e.g. Telegram and the WebUI both bind `agent-runtime`),
 * so selection groups by target capability and keeps at most one binding per
 * integrating provider (first in iteration order wins). A self-binding whose
 * provider is the capability supplier itself (e.g. Hermes built-in memory) is
 * a fallback: it is dropped whenever an explicit external binding targets the
 * same capability (ADR-0004). Output order follows the order bindings are
 * first claimed.
 *
 * Bindings whose provider is selected but whose target capability is supplied
 * by nobody are returned as `dangling`; they are never silently skipped
 * (Architecture Principle 15).
 */
const chooseBindings = (
  selected: Array<ProviderDescriptor>,
  providedBy: Map<Capability, ProviderId>,
  bindings: Iterable<Binding>,
): BindingSelection => {
  const selectedIds = new Set(selected.map((descriptor) => descriptor.id));
  const byCapability = new Map<Capability, Array<ChosenBinding>>();
  const claimOrder: Array<Capability> = [];
  const danglingByIdentity = new Map<string, DanglingBinding>();
  for (const binding of bindings) {
    if (!selectedIds.has(binding.provider)) continue;
    const runtime = providedBy.get(binding.targetCapability);
    if (runtime === undefined) {
      // Selected provider whose integration cannot attach anywhere: surfaced
      // as an unresolved conflict instead of being silently dropped.
      const identity = `${binding.provider}\u0000${binding.targetCapability}`;
      if (!danglingByIdentity.has(identity)) {
        danglingByIdentity.set(identity, {
          integration: binding.provider,
          targetCapability: binding.targetCapability,
          bindingId: binding.id,
        });
      }
      continue;
    }
    const chosen: ChosenBinding = {
      integration: binding.provider,
      runtime,
      targetCapability: binding.targetCapability,
      bindingId: binding.id,
      ...(binding.contributes === undefined ? {} : { contributes: binding.contributes }),
    };
    let group = byCapability.get(binding.targetCapability);
    if (group === undefined) {
      group = [];
      byCapability.set(binding.targetCapability, group);
      claimOrder.push(binding.targetCapability);
    }
    if (group.some((existing) => existing.integration === binding.provider)) continue;
    group.push(chosen);
  }
  const chosen: Array<ChosenBinding> = [];
  for (const capability of claimOrder) {
    const group = byCapability.get(capability) ?? [];
    const externals = group.filter((binding) => binding.integration !== binding.runtime);
    chosen.push(...(externals.length > 0 ? externals : group));
  }
  return { chosen, dangling: [...danglingByIdentity.values()] };
};

/** The catalog kind required by each provider-selection slot. */
const expectedKindForSlot = (
  slot: ProviderSelectionSlot,
): "runtime" | "service" | "integration" => {
  switch (slot) {
    case "runtime":
      return "runtime";
    case "memory":
      return "service";
    case "interface":
      return "integration";
  }
};

/**
 * Verify that a selected provider is actually represented by the catalog role
 * the StackSpec field describes. Provider ids are intentionally shared across
 * slots, so existence alone is not enough to make a reference meaningful.
 */
const validateProviderRole = (
  reference: RequestedProviderReference,
  descriptor: ProviderDescriptor,
): Result.Result<void, ProviderRoleMismatchError> => {
  const expectedKind = expectedKindForSlot(reference.slot);
  if (descriptor.kind === expectedKind) return Result.succeed(undefined);
  return Result.fail({
    _tag: "ProviderRoleMismatch",
    code: "KL-RES-006",
    message:
      `Provider "${descriptor.id}" selected at "${reference.path}" has kind ` +
      `"${descriptor.kind}", but the ${reference.slot} slot requires a ` +
      `"${expectedKind}" provider.`,
    path: reference.path,
    providerId: descriptor.id,
    slot: reference.slot,
    expectedKind,
    actualKind: descriptor.kind,
  });
};

/**
 * A selected memory/interface must claim a binding into the selected runtime.
 * Bindings that cannot attach are retained as KL-RES-004 conflicts, so this
 * guard only rejects true no-op selections that have no applicable or dangling
 * binding at all.
 */
const validateSelectedBindings = (
  references: ReadonlyArray<RequestedProviderReference>,
  selected: ReadonlyArray<ProviderDescriptor>,
  selection: BindingSelection,
  runtimeProvider: ProviderId,
): Result.Result<void, ProviderBindingUnavailableError> => {
  const selectedById = new Map(selected.map((descriptor) => [descriptor.id, descriptor]));
  const checked = new Set<string>();
  for (const reference of references) {
    if (reference.slot === "runtime") continue;
    if (checked.has(reference.providerId)) continue;
    checked.add(reference.providerId);
    const descriptor = selectedById.get(reference.providerId);
    if (descriptor === undefined) continue;
    const hasRuntimeBinding = selection.chosen.some(
      (binding) => binding.integration === descriptor.id && binding.runtime === runtimeProvider,
    );
    const hasDanglingBinding = selection.dangling.some(
      (binding) => binding.integration === descriptor.id,
    );
    if (hasRuntimeBinding || hasDanglingBinding) continue;
    return Result.fail({
      _tag: "ProviderBindingUnavailable",
      code: "KL-RES-007",
      message:
        `Provider "${descriptor.id}" selected at "${reference.path}" has no binding ` +
        `into runtime "${runtimeProvider}"; the selection would be a no-op.`,
      path: reference.path,
      providerId: descriptor.id,
      slot: reference.slot,
      runtimeProvider,
    });
  }
  return Result.succeed(undefined);
};

/**
 * Expand the transitive dependency closure contributed by `chosenBindings`.
 *
 * Expansion rule (documented contract): starting from the direct dependency
 * contributions of the chosen bindings, each discovered provider contributes
 * further dependencies through its own catalog bindings whose target
 * capability is supplied within the resolved selection (the selected providers
 * plus everything discovered so far). Dependencies already present in
 * `selectedProviders` are part of the explicit selection, not transitive
 * additions, and are excluded from the result while still expanding their own
 * contributions. Discovery is breadth-first with first-appearance ordering;
 * a visited set keyed by provider id makes cycles safe. A dependency id that
 * does not exist in the catalog fails loudly (AD-022) instead of being skipped.
 */
const expandTransitiveDependencies = (
  chosenBindings: Array<ChosenBinding>,
  selectedIds: ReadonlySet<ProviderId>,
  descriptorsById: ReadonlyMap<string, ProviderDescriptor>,
  bindingsByProvider: ReadonlyMap<ProviderId, Array<Binding>>,
  suppliedCapabilities: ReadonlySet<Capability>,
): Result.Result<
  Array<ProviderId>,
  UnknownDependencyReferenceError | UnsatisfiedDependencyCapabilityError
> => {
  const discoveredIds: Array<ProviderId> = [];
  const discovered: Array<{
    readonly descriptor: ProviderDescriptor;
    readonly sourceBindingId: string;
  }> = [];
  const seen = new Set<ProviderId>(selectedIds);
  const supplied = new Set<Capability>(suppliedCapabilities);
  const queue: Array<{ providerId: ProviderId; sourceBindingId: string }> = [];
  for (const binding of chosenBindings) {
    for (const dependency of binding.contributes?.dependencies ?? []) {
      if (!seen.has(dependency)) {
        seen.add(dependency);
        queue.push({ providerId: dependency, sourceBindingId: binding.bindingId });
      }
    }
  }
  while (queue.length > 0) {
    const { providerId, sourceBindingId } = queue.shift() as {
      providerId: ProviderId;
      sourceBindingId: string;
    };
    const descriptor = descriptorsById.get(providerId);
    if (descriptor === undefined) {
      return Result.fail({
        _tag: "UnknownDependencyReference",
        code: "KL-RES-005",
        message:
          `Binding "${sourceBindingId}" contributes dependency "${providerId}", ` +
          "which is not present in the catalog.",
        path: `bindings.${sourceBindingId}.contributes.dependencies`,
        providerId,
        sourceBindingId,
      });
    }
    discoveredIds.push(providerId);
    discovered.push({ descriptor, sourceBindingId });
    // A discovered provider widens the supply horizon: its own capabilities
    // make further binding contributions visible to the closure.
    for (const capability of descriptor.providesCapabilities) {
      supplied.add(capability);
    }
    // A newly discovered provider can supply a capability that activates a
    // binding on an EARLIER sibling. Re-scan every discovered provider after
    // widening the supply set so the closure is independent of queue order.
    // `seen` keeps this fixed-point traversal finite and cycle-safe.
    for (const candidate of discovered) {
      for (const binding of bindingsByProvider.get(candidate.descriptor.id) ?? []) {
        if (!supplied.has(binding.targetCapability)) continue;
        for (const dependency of binding.contributes?.dependencies ?? []) {
          if (!seen.has(dependency)) {
            seen.add(dependency);
            queue.push({ providerId: dependency, sourceBindingId: binding.id });
          }
        }
      }
    }
  }
  // Validate the complete discovered closure after traversal. This lets a
  // dependency satisfy a sibling dependency's requirement regardless of BFS
  // queue order, while still failing before any plan or artifact exists.
  const allSupplied = new Set(supplied);
  for (const { descriptor } of discovered) {
    for (const capability of descriptor.providesCapabilities) {
      allSupplied.add(capability);
    }
  }
  for (const { descriptor, sourceBindingId } of discovered) {
    for (const capability of descriptor.requiresCapabilities) {
      if (allSupplied.has(capability)) continue;
      return Result.fail({
        _tag: "UnsatisfiedDependencyCapability",
        code: "KL-RES-008",
        message:
          `Transitive dependency provider "${descriptor.id}" requires capability ` +
          `"${capability}", which no selected or discovered provider supplies ` +
          `(introduced by binding "${sourceBindingId}").`,
        path: `bindings.${sourceBindingId}.contributes.dependencies`,
        providerId: descriptor.id,
        capability,
        sourceBindingId,
      });
    }
  }
  return Result.succeed(discoveredIds);
};

/**
 * Add the applicable bindings belonging to discovered providers. Dependency
 * closure previously tracked only provider ids, which meant a discovered
 * provider's environment, configuration, warnings, and mounts disappeared
 * before planning. Direct bindings keep their original order; discovered
 * bindings append in catalog order so output remains deterministic.
 */
const materializeTransitiveBindings = (
  chosenBindings: Array<ChosenBinding>,
  selected: Array<ProviderDescriptor>,
  transitiveDependencies: Array<ProviderId>,
  descriptorsById: ReadonlyMap<string, ProviderDescriptor>,
  bindings: Array<Binding>,
): Array<ChosenBinding> => {
  if (transitiveDependencies.length === 0) return chosenBindings;

  const transitiveSet = new Set(transitiveDependencies);
  const allDescriptors = [
    ...selected,
    ...transitiveDependencies.flatMap((providerId) => {
      const descriptor = descriptorsById.get(providerId);
      return descriptor === undefined ? [] : [descriptor];
    }),
  ];
  const providedBy = new Map<Capability, ProviderId>();
  for (const descriptor of allDescriptors) {
    for (const capability of descriptor.providesCapabilities) {
      if (!providedBy.has(capability)) providedBy.set(capability, descriptor.id);
    }
  }
  const expanded = chooseBindings(allDescriptors, providedBy, bindings).chosen;
  const directBindingIds = new Set(chosenBindings.map((binding) => binding.bindingId));
  return [
    ...chosenBindings,
    ...expanded.filter(
      (binding) =>
        transitiveSet.has(binding.integration) && !directBindingIds.has(binding.bindingId),
    ),
  ];
};

/** Deterministic recursive merge for provider configuration fragments. */
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const mergeConfiguration = (
  base: Record<string, unknown>,
  contribution: Record<string, unknown>,
): Record<string, unknown> => {
  const merged: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(contribution)) {
    const existing = merged[key];
    merged[key] =
      isRecord(existing) && isRecord(value) ? mergeConfiguration(existing, value) : value;
  }
  return merged;
};

/**
 * Resolve the runtime/memory/interface selections of `spec` against
 * `catalog` and its binding catalog. Every selected memory/interface must
 * resolve to an applicable (or explicitly dangling) binding; otherwise the
 * selection is rejected instead of becoming a silent no-op. Returns a
 * `ResolvedStack` on success or a single typed `ResolutionError` identifying
 * the first unresolved requirement.
 *
 * Populated fields beyond Phase 2:
 * - `transitiveDependencies`: closure over binding dependency contributions.
 * - `normalizedConfiguration`: configuration contributions merged per provider.
 * - `warnings`: warning strings contributed by chosen bindings (deduplicated,
 *   first occurrence kept).
 * - `unresolvedConflicts`: selected-provider bindings that cannot attach to
 *   any selected provider's capabilities (`KL-RES-004`), never chosen.
 */
export function resolveStack(
  spec: StackSpec,
  catalog: Iterable<ProviderDescriptor>,
  bindings: Iterable<Binding> = [],
): Result.Result<ResolvedStack, ResolutionError> {
  const byId = new Map<string, ProviderDescriptor>();
  for (const descriptor of catalog) {
    byId.set(descriptor.id, descriptor);
  }

  const references = requestedReferences(spec);
  const selected: Array<ProviderDescriptor> = [];
  for (const { path, providerId } of references) {
    const descriptor = byId.get(providerId);
    if (descriptor === undefined) {
      return Result.fail({
        _tag: "UnknownProviderReference",
        code: "KL-RES-001",
        message: `Provider "${providerId}" referenced at "${path}" is not present in the catalog.`,
        path,
        providerId,
      });
    }
    selected.push(descriptor);
  }

  // The model provider is curated data too: an unknown model provider must
  // fail loudly rather than produce a stack whose model access cannot work.
  if (spec.spec.model !== undefined && !byId.has(spec.spec.model.provider)) {
    const providerId = spec.spec.model.provider;
    return Result.fail({
      _tag: "UnknownModelProvider",
      code: "KL-RES-003",
      message:
        `Model provider "${providerId}" referenced at "spec.model.provider" is not present ` +
        "in the catalog.",
      path: "spec.model.provider",
      providerId,
    });
  }

  if (spec.spec.model !== undefined) {
    const modelDescriptor = byId.get(spec.spec.model.provider);
    // The existence pass above guarantees this lookup succeeds. Keep the
    // guard explicit so this check remains total if that pass changes.
    if (
      modelDescriptor !== undefined &&
      !modelDescriptor.providesCapabilities.includes(MODEL_ACCESS_CAPABILITY)
    ) {
      const providerId = spec.spec.model.provider;
      return Result.fail({
        _tag: "ModelCapabilityMissing",
        code: "KL-RES-009",
        message:
          `Model provider "${providerId}" referenced at "spec.model.provider" does not ` +
          'provide required capability "model-access".',
        path: "spec.model.provider",
        providerId,
        capability: "model-access",
      });
    }
  }

  const provided = new Set<string>();
  const providedBy = new Map<Capability, ProviderId>();
  for (const descriptor of selected) {
    for (const capability of descriptor.providesCapabilities) {
      provided.add(capability);
      if (!providedBy.has(capability)) {
        providedBy.set(capability, descriptor.id);
      }
    }
  }

  for (const descriptor of selected) {
    for (const capability of descriptor.requiresCapabilities) {
      if (!provided.has(capability)) {
        // First unsatisfied requirement wins; fail loudly instead of
        // continuing with a partially satisfied selection.
        const path = references.find((reference) => reference.providerId === descriptor.id)?.path;
        return Result.fail({
          _tag: "UnsatisfiedCapability",
          code: "KL-RES-002",
          message:
            `Provider "${descriptor.id}" requires capability "${capability}", ` +
            `which no selected provider supplies (path "${path ?? descriptor.id}").`,
          path: path ?? descriptor.id,
          providerId: descriptor.id,
          capability,
        });
      }
    }
  }

  // Provider role validation happens after selected-provider capability
  // checks. This preserves the more actionable KL-RES-002 diagnostic for a
  // selected integration whose runtime cannot satisfy its requirement, while
  // still rejecting otherwise-compatible references in the wrong slot.
  for (const reference of references) {
    const descriptor = byId.get(reference.providerId);
    // The existence pass above guarantees this lookup succeeds. Keep the
    // guard explicit so the role check remains total if that pass changes.
    if (descriptor === undefined) continue;
    const role = validateProviderRole(reference, descriptor);
    if (Result.isFailure(role)) return Result.fail(role.failure);
  }

  // Materialize once: callers may provide a generator, and binding selection
  // plus dependency expansion both need to traverse the same catalog facts.
  const catalogBindings = [...bindings];
  const selection = chooseBindings(selected, providedBy, catalogBindings);
  const chosenBindings = selection.chosen;

  // Every selected memory/interface must have an applicable or explicitly
  // dangling binding; otherwise its selection would be a silent no-op.
  const bindingValidation = validateSelectedBindings(
    references,
    selected,
    selection,
    spec.spec.runtime.provider,
  );
  if (Result.isFailure(bindingValidation)) return Result.fail(bindingValidation.failure);

  const bindingsByProvider = new Map<ProviderId, Array<Binding>>();
  for (const binding of catalogBindings) {
    const existing = bindingsByProvider.get(binding.provider);
    if (existing === undefined) {
      bindingsByProvider.set(binding.provider, [binding]);
    } else {
      existing.push(binding);
    }
  }

  const transitiveDependenciesResult = expandTransitiveDependencies(
    chosenBindings,
    new Set(selected.map((descriptor) => descriptor.id)),
    byId,
    bindingsByProvider,
    new Set(providedBy.keys()),
  );
  if (Result.isFailure(transitiveDependenciesResult)) {
    return Result.fail(transitiveDependenciesResult.failure);
  }
  const transitiveDependencies = transitiveDependenciesResult.success;

  // Dependencies are deployment-neutral provider ids, but their applicable
  // bindings still carry runtime facts that must reach the plan.
  const resolvedBindings = materializeTransitiveBindings(
    chosenBindings,
    selected,
    transitiveDependencies,
    byId,
    catalogBindings,
  );

  // Normalized configuration: one record per contributing provider, recursively
  // merged in chosen-binding order (later scalar keys win within the provider).
  // The PRD defines no spec-level override mechanism, so specifications
  // currently contribute nothing here; when the schema gains configuration
  // fields those overrides will layer on top of these defaults.
  const normalizedConfiguration: Record<string, Record<string, unknown>> = {};
  const warnings: Array<string> = [];
  const seenWarnings = new Set<string>();
  for (const chosen of resolvedBindings) {
    const contribution = chosen.contributes;
    if (contribution?.configuration !== undefined) {
      const existing = normalizedConfiguration[chosen.integration] ?? {};
      normalizedConfiguration[chosen.integration] = mergeConfiguration(
        existing,
        contribution.configuration,
      );
    }
    for (const warning of contribution?.warnings ?? []) {
      if (!seenWarnings.has(warning)) {
        seenWarnings.add(warning);
        warnings.push(warning);
      }
    }
  }

  // Unresolved conflicts: selected-provider bindings whose target capability
  // no selected provider supplies. Recorded with the stable KL-RES-004 code;
  // the application shell fails validation before any write when non-empty.
  const unresolvedConflicts = selection.dangling.map((conflict) => ({
    code: UNRESOLVED_BINDING_CONFLICT_CODE,
    message:
      `Binding "${conflict.bindingId}" of selected provider "${conflict.integration}" targets ` +
      `capability "${conflict.targetCapability}", which no selected provider supplies.`,
    providers: [conflict.integration],
  }));
  // Required secrets: the model credential plus every secret environment
  // requirement contributed by a chosen binding, deduplicated by name in
  // first-appearance order (deterministic; names only, never values).
  const requiredSecrets: Array<{ environment: EnvironmentVariableName }> = [];
  const seenSecrets = new Set<string>();
  const collectSecret = (name: EnvironmentVariableName): void => {
    if (seenSecrets.has(name)) return;
    seenSecrets.add(name);
    requiredSecrets.push({ environment: name });
  };
  if (spec.spec.model !== undefined) {
    collectSecret(spec.spec.model.credential.environment);
  }
  for (const chosen of resolvedBindings) {
    for (const requirement of chosen.contributes?.environmentRequirements ?? []) {
      if (requirement.secret === true) {
        collectSecret(requirement.name);
      }
    }
  }

  return Result.succeed({
    stackName: spec.metadata.name,
    ...(spec.spec.model === undefined ? {} : { model: spec.spec.model }),
    selectedProviders: selected.map((descriptor) => descriptor.id),
    chosenBindings: resolvedBindings,
    transitiveDependencies,
    normalizedConfiguration,
    requiredSecrets,
    warnings,
    unresolvedConflicts,
  });
}
