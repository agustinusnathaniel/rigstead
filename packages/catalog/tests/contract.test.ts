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
import { v01Bindings, v01Descriptors } from "#catalog.ts";
import { v01ComposeDeploymentProfile } from "#deployment-profile.ts";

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

  it("pins the provider configuration fragments consumed by the planner", () => {
    const descriptor = (id: string) => v01Descriptors.find((entry) => entry.id === id);
    expect(descriptor("hermes")?.configurationSchema).toMatchObject({
      type: "object",
      properties: {
        memory: { type: "object" },
        tool_loop_guardrails: { type: "object" },
      },
    });
    expect(descriptor("mnemosyne")?.configurationSchema).toMatchObject({
      type: "object",
      properties: { memory: { type: "object" } },
    });
    expect(descriptor("openrouter")?.configurationSchema).toMatchObject({
      type: "object",
      required: ["model", "credential"],
      properties: {
        model: { type: "string" },
        credential: { type: "object", required: ["environment"] },
      },
    });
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
    expect(secretRequirements.map((r) => r.name)).toEqual([
      "TELEGRAM_BOT_TOKEN",
      "HERMES_DASHBOARD_BASIC_AUTH_PASSWORD",
      "HERMES_DASHBOARD_BASIC_AUTH_SECRET",
      "API_SERVER_KEY",
    ]);
  });

  it("co-locates the dashboard with its authenticated Hermes gateway API", () => {
    const webui = v01ComposeDeploymentProfile.entries.find(
      (entry) => entry.provider === "hermes-webui",
    );
    expect(webui?.ports).toEqual([
      { container: 8642, host: 8642 },
      { container: 9119, host: 9119 },
    ]);
    expect(webui?.environment).toEqual([
      { name: "API_SERVER_ENABLED", value: "true" },
      { name: "API_SERVER_HOST", value: "0.0.0.0" },
      { name: "HERMES_DASHBOARD", value: "1" },
      { name: "HERMES_DASHBOARD_HOST", value: "0.0.0.0" },
    ]);
  });

  it("declares durable Hermes state and generated runtime configuration", () => {
    const hermes = v01ComposeDeploymentProfile.entries.find((entry) => entry.provider === "hermes");
    expect(hermes?.mounts).toEqual([{ source: "hermes-data", target: "/opt/data" }]);
    expect(hermes?.configuration).toEqual({
      path: "config/hermes/config.yaml",
      target: "/opt/data/config.yaml",
      format: "yaml",
      defaults: {
        memory: { memory_enabled: true, user_profile_enabled: true },
        tool_loop_guardrails: { hard_stop_enabled: true },
      },
    });
  });

  it("maps every service contribution to an explicit supported deployment profile", () => {
    for (const binding of v01Bindings) {
      const services = binding.contributes?.services ?? [];
      if (services.length === 0) continue;
      const profile = v01ComposeDeploymentProfile.entries.find(
        (entry) => entry.provider === binding.provider,
      );
      expect(profile).toBeDefined();
      expect(profile?.service).toBe(services[0]);
      expect(profile?.image).toBe(
        "nousresearch/hermes-agent:v2026.8.18@sha256:22e37bb4ed1b0f50cb6bd991dca7ecacd6c9f29df9b4a20fc989d32bc763ccf6",
      );
    }
  });

  it("models Mnemosyne as a pinned native Hermes plugin, not a fake sidecar", () => {
    const profile = v01ComposeDeploymentProfile.entries.find(
      (entry) => entry.provider === "mnemosyne",
    );
    expect(profile?.service).toBe("hermes");
    expect(profile?.commandOverride?.join("\n")).toContain("mnemosyne-memory[embeddings]==3.15.1");
    expect(profile?.commandOverride?.join("\n")).toContain("mnemosyne-hermes==0.5.0");
    expect(profile?.commandOverride?.join("\n")).toContain(
      'm.version("mnemosyne-memory") == "3.15.1"',
    );
    expect(profile?.commandOverride?.join("\n")).toContain(
      'm.version("mnemosyne-hermes") == "0.5.0"',
    );
    expect(profile?.commandOverride?.join("\n")).toContain(
      "pip install --disable-pip-version-check --upgrade",
    );
    expect(profile?.commandOverride?.join("\n")).toContain('"$$VENV/bin/mnemosyne-hermes"');
    expect(profile?.commandOverride?.join("\n")).not.toContain('"$VENV/bin/mnemosyne-hermes"');
  });

  it("warns about known incompatibilities and data-loss risks", () => {
    for (const binding of v01Bindings) {
      if ((binding.contributes?.services ?? []).length > 0) {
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
