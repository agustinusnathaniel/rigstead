/**
 * Canonical spec serialization round-trip: `klyro create` writes
 * `klyro.yaml` through {@link serializeStackSpecYaml}, and file-based input
 * reads it back through the ordinary decoder — the two flows therefore share
 * one canonical form. These tests pin determinism (byte-stable output) and
 * the decode round-trip guarantee.
 */
import { describe, expect, it } from "vite-plus/test";
import { serializeStackSpecYaml } from "../src/yaml/stringify-stack-spec.ts";
import { parseStackSpecValue } from "../src/yaml/load-stack-spec.ts";
import type { StackSpec } from "@klyro/core/schema/stack-spec";

const fullStackSpec = {
  apiVersion: "klyro.dev/v1alpha1",
  kind: "AgentStack",
  metadata: { name: "personal-agent" },
  spec: {
    runtime: { provider: "hermes" },
    memory: { provider: "mnemosyne" },
    interfaces: [{ provider: "telegram" }, { provider: "hermes-webui" }],
    model: {
      provider: "openrouter",
      model: "anthropic/example-model",
      credential: { environment: "OPENROUTER_API_KEY" },
    },
    deployment: { renderer: "compose" },
  },
} as unknown as StackSpec;

const minimalSpec = {
  apiVersion: "klyro.dev/v1alpha1",
  kind: "AgentStack",
  metadata: { name: "minimal-agent" },
  spec: {
    runtime: { provider: "hermes" },
    interfaces: [],
    deployment: { renderer: "compose" },
  },
} as unknown as StackSpec;

describe("serializeStackSpecYaml", () => {
  it("emits a canonical field order with optional sections omitted when absent", () => {
    expect(serializeStackSpecYaml(minimalSpec)).toBe(
      [
        "apiVersion: klyro.dev/v1alpha1",
        "kind: AgentStack",
        "metadata:",
        "  name: minimal-agent",
        "spec:",
        "  runtime:",
        "    provider: hermes",
        "  interfaces: []",
        "  deployment:",
        "    renderer: compose",
        "",
      ].join("\n"),
    );
  });

  it("round-trips through the file-input decoder, including optional sections", () => {
    for (const spec of [minimalSpec, fullStackSpec]) {
      const text = serializeStackSpecYaml(spec);
      const parsed = parseStackSpecValue(text, "klyro.yaml");
      if (parsed._tag === "Failure") {
        throw new Error(`round-trip failed to decode: ${parsed.failure.message}`);
      }
      expect(parsed.success).toEqual(spec);
    }
  });

  it("is byte-stable across repeated invocations", () => {
    expect(serializeStackSpecYaml(fullStackSpec)).toBe(serializeStackSpecYaml(fullStackSpec));
  });
});
