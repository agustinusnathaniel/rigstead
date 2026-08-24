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
 */
import { Result } from "effect";
import type { Binding } from "./schema/binding.ts";
import type { ProviderDescriptor } from "./schema/provider.ts";
import type { Capability, EnvironmentVariableName, ProviderId } from "./schema/primitives.ts";
import type { ChosenBinding, ResolvedStack } from "./schema/resolved-stack.ts";
import type { StackSpec } from "./schema/stack-spec.ts";

/** Stable code recorded on every entry in `ResolvedStack.unresolvedConflicts`. */
export const UNRESOLVED_BINDING_CONFLICT_CODE = "KL-RES-004";

/** Stable code identifying a resolution failure class thrown by the resolver. */
export type ResolutionErrorCode = "KL-RES-001" | "KL-RES-002" | "KL-RES-003" | "KL-RES-005";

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

/** A dependency contribution references a provider id absent from the catalog. */
export interface UnknownDependencyReferenceError extends ResolutionErrorBase {
  readonly _tag: "UnknownDependencyReference";
  readonly code: "KL-RES-005";
  readonly providerId: ProviderId;
  /** Binding id that contributed the unresolvable dependency reference. */
  readonly sourceBindingId: string;
}

/** All typed resolution failures. */
export type ResolutionError =
  | UnknownProviderReferenceError
  | UnsatisfiedCapabilityError
  | UnknownModelProviderError
  | UnknownDependencyReferenceError;

/** The provider references the resolver resolves, in deterministic order. */
const requestedReferences = (spec: StackSpec): Array<{ path: string; providerId: ProviderId }> => {
  const references: Array<{ path: string; providerId: ProviderId }> = [
    { path: "spec.runtime.provider", providerId: spec.spec.runtime.provider },
  ];
  if (spec.spec.memory !== undefined) {
    references.push({
      path: "spec.memory.provider",
      providerId: spec.spec.memory.provider,
    });
  }
  spec.spec.interfaces.forEach((selection, index) => {
    references.push({
      path: `spec.interfaces[${index}].provider`,
      providerId: selection.provider,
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
): Result.Result<Array<ProviderId>, UnknownDependencyReferenceError> => {
  const discoveredIds: Array<ProviderId> = [];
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
    // A discovered provider widens the supply horizon: its own capabilities
    // make further binding contributions visible to the closure.
    for (const capability of descriptor.providesCapabilities) {
      supplied.add(capability);
    }
    for (const binding of bindingsByProvider.get(providerId) ?? []) {
      if (!supplied.has(binding.targetCapability)) continue;
      for (const dependency of binding.contributes?.dependencies ?? []) {
        if (!seen.has(dependency)) {
          seen.add(dependency);
          queue.push({ providerId: dependency, sourceBindingId: binding.id });
        }
      }
    }
  }
  return Result.succeed(discoveredIds);
};

/**
 * Resolve the runtime/memory/interface selections of `spec` against
 * `catalog`, choosing integration bindings from `bindings` when supplied.
 * Returns a `ResolvedStack` on success or a single typed `ResolutionError`
 * identifying the first unresolved requirement.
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

  const selection = chooseBindings(selected, providedBy, bindings);
  const chosenBindings = selection.chosen;

  const bindingsByProvider = new Map<ProviderId, Array<Binding>>();
  for (const binding of bindings) {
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

  // Normalized configuration: one record per contributing provider, shallow-
  // merged in chosen-binding order (later keys win within the same provider).
  // The PRD defines no spec-level override mechanism, so specifications
  // currently contribute nothing here; when the schema gains configuration
  // fields those overrides will layer on top of these defaults.
  const normalizedConfiguration: Record<string, Record<string, unknown>> = {};
  const warnings: Array<string> = [];
  const seenWarnings = new Set<string>();
  for (const chosen of chosenBindings) {
    const contribution = chosen.contributes;
    if (contribution?.configuration !== undefined) {
      const existing = normalizedConfiguration[chosen.integration] ?? {};
      normalizedConfiguration[chosen.integration] = {
        ...existing,
        ...contribution.configuration,
      };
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
  for (const chosen of chosenBindings) {
    for (const requirement of chosen.contributes?.environmentRequirements ?? []) {
      if (requirement.secret === true) {
        collectSecret(requirement.name);
      }
    }
  }

  return Result.succeed({
    stackName: spec.metadata.name,
    selectedProviders: selected.map((descriptor) => descriptor.id),
    chosenBindings,
    transitiveDependencies,
    normalizedConfiguration,
    requiredSecrets,
    warnings,
    unresolvedConflicts,
  });
}
