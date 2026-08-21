/**
 * Canonical `StackSpec` -> YAML serialization (PRD: "klyro.yaml is the
 * portable source specification"). The inverse of `load-stack-spec` at the
 * same platform boundary (ADR-0003): core stays environment-free; this module
 * owns the structured YAML emission.
 *
 * Determinism contract (Architecture Principle 10):
 * - field order is fixed by explicit construction (never input order),
 * - line width is disabled so wrapping can never depend on ambient settings,
 * - output always ends with exactly one trailing newline.
 *
 * Round-trip guarantee: `parseStackSpecValue(serializeStackSpecYaml(spec))`
 * yields a value deeply equal to `spec` — pinned by unit test, which is what
 * lets `klyro create` promise that interactive and flag-driven flows emit
 * byte-identical specifications.
 */
import { stringify as stringifyYaml } from "yaml";
import type { StackSpec } from "@klyro/core/schema/stack-spec";

/** Serialize a decoded `StackSpec` to canonical, deterministic YAML text. */
export function serializeStackSpecYaml(spec: StackSpec): string {
  const document = {
    apiVersion: spec.apiVersion,
    kind: spec.kind,
    metadata: {
      name: spec.metadata.name,
    },
    spec: {
      runtime: {
        provider: spec.spec.runtime.provider,
      },
      ...(spec.spec.memory === undefined
        ? {}
        : { memory: { provider: spec.spec.memory.provider } }),
      interfaces: spec.spec.interfaces.map((selection) => ({ provider: selection.provider })),
      ...(spec.spec.model === undefined
        ? {}
        : {
            model: {
              provider: spec.spec.model.provider,
              model: spec.spec.model.model,
              credential: { environment: spec.spec.model.credential.environment },
            },
          }),
      deployment: {
        renderer: spec.spec.deployment.renderer,
      },
    },
  };
  // lineWidth: 0 disables folding entirely — no ambient-width dependence.
  return `${stringifyYaml(document, { lineWidth: 0 })}`;
}
