/**
 * Catalog-derived prompt options (US-01: "no compatibility rule exists only
 * inside a prompt"). The wizard's menus are enumerated from DECLARED catalog
 * facts — descriptor capabilities and binding targets — never from a
 * CLI-local compatibility table:
 *
 * - interface candidates consume a capability the chosen runtime provides
 *   (`requiresCapabilities` intersects the runtime's `providesCapabilities`);
 * - memory candidates attach to a runtime-provided capability through an
 *   explicit binding while requiring nothing of the runtime itself (external
 *   infrastructure in a runtime-owned slot);
 * - model providers declare the `model-access` capability (mere-existence
 *   resolution cannot distinguish them);
 * - every candidate is finally confirmed by running the SHARED pure resolver
 *   (`resolveStack`) on a probe spec occupying that slot.
 *
 * Slot membership only organizes menus. Whatever the user picks is decoded
 * and resolved AGAIN by the pipeline before any write, so invalid picks fail
 * with stable `KL-RES-*` diagnostics exactly like file-based input.
 */
import type { Binding } from "@klyro/core/schema/binding";
import type { Capability } from "@klyro/core/schema/primitives";
import type { ProviderDescriptor } from "@klyro/core/schema/provider";
import type { StackSpec } from "@klyro/core/schema/stack-spec";
import { resolveStack } from "@klyro/core/resolve";

/** A display-ready prompt choice. */
export interface ProviderOption {
  readonly value: string;
  readonly label: string;
  readonly hint?: string;
}

const MODEL_ACCESS_CAPABILITY = "model-access" as Capability;

const descriptorOption = (descriptor: ProviderDescriptor): ProviderOption => ({
  value: descriptor.id,
  label: descriptor.displayName,
  hint: descriptor.description,
});

/** Runtime choices: every descriptor of kind `runtime`, in curation order. */
export function runtimeOptions(
  descriptors: ReadonlyArray<ProviderDescriptor>,
): Array<ProviderOption> {
  return descriptors.filter((descriptor) => descriptor.kind === "runtime").map(descriptorOption);
}

/**
 * Whether `candidateId` resolves when its provider occupies the given spec
 * slot against `runtimeId` — the same resolver the pipeline runs.
 */
function resolvesInSlot(
  descriptors: ReadonlyArray<ProviderDescriptor>,
  bindings: ReadonlyArray<Binding>,
  runtimeId: string,
  slot: { memory?: string; interfaces?: Array<string> },
): boolean {
  const probe = {
    apiVersion: "klyro.dev/v1alpha1",
    kind: "AgentStack",
    metadata: { name: "klyro-probe" },
    spec: {
      runtime: { provider: runtimeId },
      ...(slot.memory === undefined ? {} : { memory: { provider: slot.memory } }),
      interfaces: (slot.interfaces ?? []).map((provider) => ({ provider })),
      deployment: { renderer: "compose" },
    },
  } as unknown as StackSpec;
  const result = resolveStack(probe, descriptors, bindings);
  return result._tag === "Success" && result.success.unresolvedConflicts.length === 0;
}

/**
 * External memory candidates: providers that bind a runtime-provided
 * capability without requiring anything OF the runtime, confirmed resolvable
 * in the `spec.memory` slot. Externals like Mnemosyne qualify; integrations
 * that depend on the runtime (Telegram, WebUI) do not.
 */
export function memoryCandidateIds(
  descriptors: ReadonlyArray<ProviderDescriptor>,
  bindings: ReadonlyArray<Binding>,
  runtimeId: string,
): Array<string> {
  const runtime = descriptors.find((descriptor) => descriptor.id === runtimeId);
  if (runtime === undefined) return [];
  return descriptors
    .filter((descriptor) => descriptor.id !== runtimeId)
    .filter(
      (descriptor) =>
        !descriptor.requiresCapabilities.some((capability) =>
          runtime.providesCapabilities.includes(capability),
        ),
    )
    .filter((descriptor) =>
      (bindings ?? []).some(
        (binding) =>
          binding.provider === descriptor.id &&
          runtime.providesCapabilities.includes(binding.targetCapability),
      ),
    )
    .filter((descriptor) =>
      resolvesInSlot(descriptors, bindings, runtimeId, { memory: descriptor.id }),
    )
    .map((descriptor) => descriptor.id);
}

/**
 * Interface candidates: providers consuming a runtime-provided capability,
 * confirmed resolvable as an `spec.interfaces` entry, minus anything already
 * offered in the memory menu (pure presentation deduplication).
 */
export function interfaceCandidateIds(
  descriptors: ReadonlyArray<ProviderDescriptor>,
  bindings: ReadonlyArray<Binding>,
  runtimeId: string,
  excludeIds: ReadonlyArray<string>,
): Array<string> {
  const runtime = descriptors.find((descriptor) => descriptor.id === runtimeId);
  if (runtime === undefined) return [];
  return descriptors
    .filter((descriptor) => descriptor.id !== runtimeId && !excludeIds.includes(descriptor.id))
    .filter((descriptor) =>
      descriptor.requiresCapabilities.some((capability) =>
        runtime.providesCapabilities.includes(capability),
      ),
    )
    .filter((descriptor) =>
      resolvesInSlot(descriptors, bindings, runtimeId, { interfaces: [descriptor.id] }),
    )
    .map((descriptor) => descriptor.id);
}

/**
 * Model-provider candidates: descriptors declaring the `model-access`
 * capability, in curation order.
 */
export function modelProviderIds(descriptors: ReadonlyArray<ProviderDescriptor>): Array<string> {
  return descriptors
    .filter((descriptor) => descriptor.providesCapabilities.includes(MODEL_ACCESS_CAPABILITY))
    .map((descriptor) => descriptor.id);
}
