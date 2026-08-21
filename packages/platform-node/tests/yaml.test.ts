/**
 * YAML loading tests (ADR-0003): YAML text → plain values at the platform
 * boundary, decoded through the canonical core schemas. The invariant under
 * test: loading from YAML text yields EXACTLY the same canonical value as
 * decoding the equivalent plain object directly — one canonical in-memory
 * representation regardless of authoring format.
 */
import { describe, expect, it } from "vite-plus/test";
import { canonicalJsonStringify } from "@klyro/core/schema/serialize";
import { decodeUnknownResult } from "@klyro/core/schema/parse";
import { StackSpec } from "@klyro/core/schema/stack-spec";
import { parseStackSpecValue } from "../src/yaml/load-stack-spec.ts";

const supportedStackYaml = `
apiVersion: klyro.dev/v1alpha1
kind: AgentStack

metadata:
  name: personal-agent

spec:
  runtime:
    provider: hermes

  memory:
    provider: mnemosyne

  interfaces:
    - provider: telegram
    - provider: hermes-webui

  model:
    provider: openrouter
    model: anthropic/example-model
    credential:
      environment: OPENROUTER_API_KEY

  deployment:
    renderer: compose
`;

const supportedStackPlain = {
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
};

describe("parseStackSpecValue", () => {
  it("decodes YAML text to the identical canonical JSON as a direct decode", () => {
    const fromYaml = parseStackSpecValue(supportedStackYaml, "klyro.yaml");
    if (fromYaml._tag !== "Success")
      throw new Error(`yaml parse failed: ${String(fromYaml.failure)}`);
    const direct = decodeUnknownResult(StackSpec)(supportedStackPlain);
    if (direct._tag !== "Success") throw new Error("direct decode failed");
    expect(canonicalJsonStringify(fromYaml.success)).toBe(canonicalJsonStringify(direct.success));
  });

  it("is deterministic across repeated parses of identical text", () => {
    const first = parseStackSpecValue(supportedStackYaml, "klyro.yaml");
    const second = parseStackSpecValue(supportedStackYaml, "klyro.yaml");
    if (first._tag !== "Success" || second._tag !== "Success") throw new Error("expected success");
    expect(canonicalJsonStringify(second.success)).toBe(canonicalJsonStringify(first.success));
  });

  it("fails with YamlParseError on malformed YAML", () => {
    const result = parseStackSpecValue("foo: [unclosed", "klyro.yaml");
    expect(result._tag).toBe("Failure");
    if (result._tag !== "Failure") return;
    expect(result.failure._tag).toBe("YamlParseError");
    expect(result.failure.code).toBe("KL-CFG-002");
    expect(result.failure.path).toBe("klyro.yaml");
  });

  it("fails loudly on multi-document sources instead of parsing one silently", () => {
    const multiDoc = `${supportedStackYaml}\n---\nmetadata:\n  name: other\n`;
    const result = parseStackSpecValue(multiDoc, "klyro.yaml");
    expect(result._tag).toBe("Failure");
    if (result._tag !== "Failure") return;
    expect(result.failure._tag).toBe("YamlParseError");
  });

  it("fails with ConfigDecodeError when an empty document parses to null", () => {
    for (const text of ["", "# only a comment\n"]) {
      const result = parseStackSpecValue(text, "klyro.yaml");
      expect(result._tag).toBe("Failure");
      if (result._tag !== "Failure") continue;
      expect(result.failure._tag).toBe("ConfigDecodeError");
      expect(result.failure.message).toContain("document is empty");
    }
  });

  it("fails with ConfigDecodeError preserving field paths for unknown fields", () => {
    const badYaml = `
apiVersion: klyro.dev/v1alpha1
kind: AgentStack
metadata:
  name: personal-agent
spec:
  runtimes:
    provider: hermes
  interfaces: []
  deployment:
    renderer: compose
`;
    const result = parseStackSpecValue(badYaml, "klyro.yaml");
    expect(result._tag).toBe("Failure");
    if (result._tag !== "Failure") return;
    expect(result.failure._tag).toBe("ConfigDecodeError");
    expect(result.failure.code).toBe("KL-CFG-003");
    // The schema issue message keeps the offending field path visible.
    expect(result.failure.message).toContain("runtimes");
  });
});
