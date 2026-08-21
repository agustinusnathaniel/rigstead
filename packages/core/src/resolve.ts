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
 * Diagnostic codes follow a stable `KL-RES-###` convention so fixtures and
 * golden tests can assert exact error identity across releases.
 */
import { Result } from "effect";
import type { Binding } from "./schema/binding.ts";
import type { ProviderDescriptor } from "./schema/provider.ts";
import type { Capability, EnvironmentVariableName, ProviderId } from "./schema/primitives.ts";
import type { ChosenBinding, ResolvedStack } from "./schema/resolved-stack.ts";
import type { StackSpec } from "./schema/stack-spec.ts";

/** Stable code identifying a resolution failure class. */
export type ResolutionErrorCode = "KL-RES-001" | "KL-RES-002";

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

/** All typed resolution failures. */
export type ResolutionError = UnknownProviderReferenceError | UnsatisfiedCapabilityError;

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
 * Select the bindings that apply to the selected providers, deterministically.
 *
 * A binding qualifies when its provider is selected and its target capability
 * is supplied by a selected provider. Multiple integrations may bind the same
 * runtime capability (e.g. Telegram and the WebUI both bind `agent-runtime`),
 * so selection groups by target capability and keeps at most one binding per
 * integrating provider (first in iteration order wins). A self-binding whose
 * provider is the capability supplier itself (e.g. Hermes built-in memory) is
 * a fallback: it is dropped whenever an explicit external binding targets the
 * same capability. Output order follows the order bindings are first claimed.
 */
const chooseBindings = (
  selected: Array<ProviderDescriptor>,
  providedBy: Map<Capability, ProviderId>,
  bindings: Iterable<Binding>,
): Array<ChosenBinding> => {
  const selectedIds = new Set(selected.map((descriptor) => descriptor.id));
  const byCapability = new Map<Capability, Array<ChosenBinding>>();
  const claimOrder: Array<Capability> = [];
  for (const binding of bindings) {
    if (!selectedIds.has(binding.provider)) continue;
    const runtime = providedBy.get(binding.targetCapability);
    if (runtime === undefined) continue;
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
  return chosen;
};

/**
 * Resolve the runtime/memory/interface selections of `spec` against
 * `catalog`, choosing integration bindings from `bindings` when supplied.
 * Returns a `ResolvedStack` on success or a single typed `ResolutionError`
 * identifying the first unresolved requirement.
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

  const chosenBindings = chooseBindings(selected, providedBy, bindings);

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
    transitiveDependencies: [],
    normalizedConfiguration: {},
    requiredSecrets,
    warnings: [],
    unresolvedConflicts: [],
  });
}
