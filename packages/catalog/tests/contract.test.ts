/**
 * Provider contract tests for the curated v0.1 catalog (PRD "Provider
 * contract tests"): every descriptor decodes through the canonical schema,
 * identifiers are unique, bindings are valid and attached to their own
 * provider, secret requirements carry names only, persistence contributions
 * are explicit, and the catalog's capability graph is closed.
 *
 * Catalog modules decode at load time, so a malformed curated entry crashes
 * on import; these tests additionally pin the structural invariants that
 * decode alone cannot express.
 */
import { describe, expect, it } from "vite-plus/test";
import type { Capability } from "@klyro/core/schema/primitives";
import { v01Bindings, v01Descriptors } from "../src/catalog.ts";

describe("v0.1 catalog — descriptor contracts", () => {
  it("contains exactly the advertised v0.1 providers", () => {
    expect(v01Descriptors.map((descriptor) => descriptor.id)).toEqual([
      "hermes",
      "mnemosyne",
      "telegram",
      "hermes-webui",
      "openrouter",
    ]);
  });

  it("uses unique stable identifiers", () => {
    const ids = v01Descriptors.map((descriptor) => descriptor.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("pins every status to the ADR-0002 literal set", () => {
    for (const descriptor of v01Descriptors) {
      expect(["experimental", "supported", "deprecated"]).toContain(descriptor.status);
    }
  });

  it("documents every provider with at least one reference", () => {
    for (const descriptor of v01Descriptors) {
      expect(descriptor.documentationReferences.length).toBeGreaterThan(0);
    }
  });

  it("declares configuration schemas for deployable providers", () => {
    for (const descriptor of v01Descriptors) {
      if (descriptor.kind === "runtime" || descriptor.kind === "service") {
        expect(descriptor.configurationSchema).toBeDefined();
      }
    }
  });
});

describe("v0.1 catalog — binding contracts", () => {
  it("pins every binding kind to the ADR-0002 literal set", () => {
    for (const binding of v01Bindings) {
      expect(["native", "mcp", "runtime-extension"]).toContain(binding.kind);
    }
  });

  it("attaches every binding to its own provider", () => {
    const ids = new Set(v01Descriptors.map((descriptor) => descriptor.id));
    for (const binding of v01Bindings) {
      expect(ids.has(binding.provider)).toBe(true);
    }
  });

  it("targets only capabilities provided by some catalog provider", () => {
    const provided = new Set(v01Descriptors.flatMap((d) => d.providesCapabilities));
    for (const binding of v01Bindings) {
      expect(provided.has(binding.targetCapability)).toBe(true);
    }
  });

  it("represents credentials as environment-variable names only", () => {
    const secretRequirements = v01Bindings.flatMap((binding) =>
      (binding.contributes?.environmentRequirements ?? []).filter((r) => r.secret === true),
    );
    expect(secretRequirements.map((r) => r.name)).toEqual(["TELEGRAM_BOT_TOKEN"]);
  });

  it("declares persistence contributions for stateful providers", () => {
    const mountsByBinding = new Map(
      v01Bindings.map((binding) => [binding.id, binding.contributes?.mounts ?? []]),
    );
    expect(mountsByBinding.get("hermes-builtin-memory")).toEqual([
      { source: "hermes-data", target: "/data" },
    ]);
    expect(mountsByBinding.get("mnemosyne-native")).toEqual([
      { source: "mnemosyne-data", target: "/data" },
    ]);
  });

  it("gives every service-contributing binding an explicit image reference", () => {
    for (const binding of v01Bindings) {
      const services = binding.contributes?.services ?? [];
      if (services.length === 0) continue;
      // A self-binding whose provider supplies its own target capability
      // (hermes-builtin-memory on hermes-memory-provider) only configures the
      // runtime service it already deploys — it contributes
      // { memoryBackend, storagePath } and deliberately no image key. Every
      // other service-contributing binding must pin an explicit image.
      const selfBinding = v01Descriptors.some(
        (descriptor) =>
          descriptor.id === binding.provider &&
          descriptor.providesCapabilities.includes(binding.targetCapability),
      );
      if (selfBinding) {
        expect(binding.contributes?.configuration?.image).toBeUndefined();
        continue;
      }
      const image = binding.contributes?.configuration?.image;
      expect(image).toBeDefined();
      expect(typeof image).toBe("string");
      expect(image as string).toMatch(/^ghcr\.io\/klyro\/[a-z-]+:v\d+\.\d+\.\d+$/);
    }
  });

  it("warns about known incompatibilities and data-loss risks", () => {
    for (const binding of v01Bindings) {
      if ((binding.contributes?.mounts ?? []).length > 0) {
        expect(binding.contributes?.warnings?.length ?? 0).toBeGreaterThan(0);
      }
    }
  });
});

describe("v0.1 catalog — capability closure", () => {
  it("satisfies every required capability within the catalog", () => {
    const provided = new Set(v01Descriptors.flatMap((d) => d.providesCapabilities));
    for (const descriptor of v01Descriptors) {
      for (const capability of descriptor.requiresCapabilities) {
        expect(provided.has(capability)).toBe(true);
      }
    }
  });

  it("provides the capabilities the PRD advertises for v0.1", () => {
    const provided = new Set(v01Descriptors.flatMap((d) => d.providesCapabilities));
    for (const capability of [
      "agent-runtime",
      "hermes-memory-provider",
      "telegram-gateway",
      "http-agent-api",
    ] as Array<Capability>) {
      expect(provided.has(capability)).toBe(true);
    }
  });
});
