/**
 * Planner unit tests: ResolvedStack + profile -> DeploymentPlan derivation
 * rules, ordering stability, env wiring attribution, and fail-loud behavior.
 * Pure — no Effect runtime, no filesystem.
 */
import { describe, expect, it } from "vite-plus/test";
import { createDeploymentPlan, type PlanError } from "#plan/create-deployment-plan.ts";
import { fixtureProfile } from "./fixtures.ts";
import { fullStackStack, minimalRuntimeStack, resolveFixture } from "./fixtures.ts";
import type { Capability, ProviderId } from "@klyro/core/schema/primitives";

const planOrFail = (stackName: "minimal" | "full") => {
  const resolved =
    stackName === "minimal" ? resolveFixture(minimalRuntimeStack) : resolveFixture(fullStackStack);
  const planned = createDeploymentPlan(resolved, fixtureProfile);
  if (planned._tag === "Failure") throw new Error(planned.failure.message);
  return { plan: planned.success, resolved };
};

describe("createDeploymentPlan — minimal runtime-only stack", () => {
  const { plan } = planOrFail("minimal");

  it("deploys only the runtime service, first", () => {
    expect(plan.logicalServices.map((service) => service.name)).toEqual(["hermes"]);
    expect(plan.logicalServices[0].provider).toBe("hermes");
    expect(plan.logicalServices[0]).toMatchObject({
      image:
        "nousresearch/hermes-agent:v2026.8.18@sha256:22e37bb4ed1b0f50cb6bd991dca7ecacd6c9f29df9b4a20fc989d32bc763ccf6",
      command: ["gateway", "run"],
      restart: "unless-stopped",
    });
  });

  it("keeps Hermes state durable and mounts generated runtime configuration", () => {
    expect(plan.volumes).toEqual([
      { name: "hermes-data", mountPoint: "/opt/data", service: "hermes" },
      {
        name: "./config/hermes/config.yaml",
        mountPoint: "/opt/data/config.yaml",
        service: "hermes",
      },
    ]);
  });

  it("requires no environment variables", () => {
    expect(plan.environmentReferences).toEqual([]);
  });

  it("does not expose a host port without a selected host-facing interface", () => {
    expect(plan.ports).toEqual([]);
  });

  it("declares one stack-derived network and no relationships", () => {
    expect(plan.networks).toEqual([{ name: "minimal-agent-net" }]);
    expect(plan.startupRelationships).toEqual([]);
  });
});

describe("createDeploymentPlan — full v0.1 stack", () => {
  const { plan, resolved } = planOrFail("full");

  it("uses one official Hermes service for native runtime integrations", () => {
    expect(plan.logicalServices.map((service) => service.name)).toEqual(["hermes"]);
    expect(plan.logicalServices[0].command?.join("\n")).toContain(
      "mnemosyne-memory[embeddings]==3.15.1",
    );
    expect(plan.ports).toEqual([
      { host: 8642, container: 8642, protocol: "tcp", service: "hermes" },
      { host: 9119, container: 9119, protocol: "tcp", service: "hermes" },
    ]);
  });

  it("attributes secrets to claiming services, model key to the runtime", () => {
    // OPENROUTER_API_KEY is unclaimed by bindings -> consumed by the runtime.
    // Native Telegram/dashboard requirements are all consumed by Hermes.
    expect(plan.environmentReferences).toEqual([
      { name: "OPENROUTER_API_KEY", secret: true, consumedBy: "hermes" },
      { name: "TELEGRAM_BOT_TOKEN", secret: true, consumedBy: "hermes" },
      {
        name: "HERMES_DASHBOARD_BASIC_AUTH_PASSWORD",
        secret: true,
        consumedBy: "hermes",
      },
      {
        name: "HERMES_DASHBOARD_BASIC_AUTH_SECRET",
        secret: true,
        consumedBy: "hermes",
      },
      { name: "API_SERVER_KEY", secret: true, consumedBy: "hermes" },
      { name: "TELEGRAM_ALLOWED_USERS", secret: false, consumedBy: "hermes" },
      {
        name: "HERMES_DASHBOARD_BASIC_AUTH_USERNAME",
        secret: false,
        consumedBy: "hermes",
      },
      {
        name: "MNEMOSYNE_HOST_LLM_ENABLED",
        secret: false,
        value: "true",
        consumedBy: "hermes",
      },
      {
        name: "MNEMOSYNE_LLM_ENABLED",
        secret: false,
        value: "true",
        consumedBy: "hermes",
      },
      {
        name: "API_SERVER_ENABLED",
        secret: false,
        value: "true",
        consumedBy: "hermes",
      },
      {
        name: "API_SERVER_HOST",
        secret: false,
        value: "0.0.0.0",
        consumedBy: "hermes",
      },
      {
        name: "HERMES_DASHBOARD",
        secret: false,
        value: "1",
        consumedBy: "hermes",
      },
      {
        name: "HERMES_DASHBOARD_HOST",
        secret: false,
        value: "0.0.0.0",
        consumedBy: "hermes",
      },
    ]);
  });

  it("uses the official persistent data path and one generated Hermes config", () => {
    expect(plan.volumes).toEqual([
      { name: "hermes-data", mountPoint: "/opt/data", service: "hermes" },
      {
        name: "./config/hermes/config.yaml",
        mountPoint: "/opt/data/config.yaml",
        service: "hermes",
      },
    ]);
  });

  it("does not render self-dependencies for native integrations", () => {
    expect(plan.startupRelationships).toEqual([]);
  });

  it("emits the merged Hermes, Mnemosyne, and model configuration", () => {
    expect(plan.configurationDocuments).toHaveLength(1);
    const document = plan.configurationDocuments[0];
    expect(document.path).toBe("config/hermes/config.yaml");
    expect(document.format).toBe("yaml");
    expect(document.content).toContain("provider: mnemosyne");
    expect(document.content).toContain("provider: openrouter");
    expect(document.content).toContain("default: anthropic/example-model");
    expect(document.content).toContain("hard_stop_enabled: true");
    expect(document.content).not.toContain("image:");
    expect(document.content.startsWith("# klyro-managed-v1:")).toBe(true);
  });

  it("lists complete artifact intents in generation order", () => {
    expect(plan.artifactIntents).toEqual([
      { path: "klyro.yaml", generator: "application-shell" },
      { path: "compose.yaml", generator: "renderer-compose" },
      { path: ".env.example", generator: "renderer-compose" },
      { path: ".gitignore", generator: "renderer-compose" },
      { path: "README.md", generator: "renderer-compose" },
      { path: "config/hermes/config.yaml", generator: "renderer-compose" },
    ]);
    expect(plan.artifactIntents.map((intent) => intent.path)).toEqual([
      "klyro.yaml",
      "compose.yaml",
      ".env.example",
      ".gitignore",
      "README.md",
      "config/hermes/config.yaml",
    ]);
    expect(resolved.stackName).toBe("personal-agent");
  });

  it("is deterministic across repeated invocations", () => {
    const again = createDeploymentPlan(resolveFixture(fullStackStack), fixtureProfile);
    expect(again._tag).toBe("Success");
    if (again._tag === "Success") {
      expect(again.success).toEqual(plan);
    }
  });
});

describe("createDeploymentPlan — fail-loud diagnostics", () => {
  const asProvider = (value: string): ProviderId => value as ProviderId;
  const asCapability = (value: string): Capability => value as Capability;

  const conflictedStack = {
    ...resolveFixture(minimalRuntimeStack),
    unresolvedConflicts: [
      {
        code: "KL-RES-004",
        message: "synthetic conflict",
        providers: [asProvider("mnemosyne")],
      },
    ],
  };

  it("rejects stacks that still carry unresolved conflicts (KL-PLN-001)", () => {
    const result = createDeploymentPlan(conflictedStack, fixtureProfile);
    expect(result._tag).toBe("Failure");
    if (result._tag === "Failure") {
      expect((result.failure as PlanError).code).toBe("KL-PLN-001");
    }
  });

  it("fails when a deploying provider lacks a profile entry (KL-PLN-002)", () => {
    const resolved = resolveFixture(minimalRuntimeStack);
    const result = createDeploymentPlan(
      { ...resolved, selectedProviders: [asProvider("ghost-runtime")] },
      { entries: [] },
    );
    expect(result._tag).toBe("Failure");
    if (result._tag === "Failure") expect(result.failure.code).toBe("KL-PLN-002");
  });

  it("fails when no image can be resolved for a service (KL-PLN-003)", () => {
    const resolved = resolveFixture(minimalRuntimeStack);
    const imageless = {
      entries: fixtureProfile.entries.map((entry) =>
        entry.provider === "hermes" ? { ...entry, image: "" } : entry,
      ),
    };
    const result = createDeploymentPlan(resolved, imageless);
    expect(result._tag).toBe("Failure");
    if (result._tag === "Failure") expect(result.failure.code).toBe("KL-PLN-003");
  });

  it("fails on dependencies that materialize no service (KL-PLN-004)", () => {
    const resolved = resolveFixture(fullStackStack);
    const dangling = {
      ...resolved,
      chosenBindings: resolved.chosenBindings.map((binding) =>
        binding.bindingId === "hermes-webui-native"
          ? {
              ...binding,
              contributes: {
                ...binding.contributes,
                dependencies: [asProvider("ghost-service")],
              },
            }
          : binding,
      ),
    };
    const result = createDeploymentPlan(dangling, fixtureProfile);
    expect(result._tag).toBe("Failure");
    if (result._tag === "Failure") {
      expect(result.failure.code).toBe("KL-PLN-004");
      expect(result.failure.subject).toBe("ghost-service");
    }
  });

  it("rejects invalid deployment-profile environment names (KL-PLN-006)", () => {
    const profile = {
      entries: fixtureProfile.entries.map((entry) =>
        entry.provider === "hermes"
          ? { ...entry, environment: [{ name: "not-an-env-name", value: "x" }] }
          : entry,
      ),
    };
    const result = createDeploymentPlan(resolveFixture(minimalRuntimeStack), profile);
    expect(result._tag).toBe("Failure");
    if (result._tag === "Failure") expect(result.failure.code).toBe("KL-PLN-006");
  });

  it("rejects out-of-range deployment-profile ports (KL-PLN-006)", () => {
    const profile = {
      entries: fixtureProfile.entries.map((entry) =>
        entry.provider === "hermes-webui"
          ? { ...entry, ports: [{ host: 70_000, container: 9119 }] }
          : entry,
      ),
    };
    const result = createDeploymentPlan(resolveFixture(fullStackStack), profile);
    expect(result._tag).toBe("Failure");
    if (result._tag === "Failure") expect(result.failure.code).toBe("KL-PLN-006");
  });

  it("rejects duplicate published host ports across services (KL-PLN-008)", () => {
    const resolved = resolveFixture(fullStackStack);
    const collisionStack = {
      ...resolved,
      selectedProviders: [...resolved.selectedProviders, asProvider("second-service")],
      chosenBindings: [
        ...resolved.chosenBindings,
        {
          integration: asProvider("second-service"),
          runtime: asProvider("hermes"),
          targetCapability: asCapability("agent-runtime"),
          bindingId: "second-service-binding",
          contributes: { services: ["second-service"] },
        },
      ],
    };
    const profile = {
      entries: [
        ...fixtureProfile.entries,
        {
          provider: "second-service",
          service: "second-service",
          image: "example/second-service:1",
          ports: [{ host: 9119, container: 8080 }],
        },
      ],
    };
    const result = createDeploymentPlan(collisionStack, profile);
    expect(result._tag).toBe("Failure");
    if (result._tag === "Failure") expect(result.failure.code).toBe("KL-PLN-008");
  });

  it("rejects deployment-profile mount sources that escape the project (KL-PLN-009)", () => {
    const profile = {
      entries: fixtureProfile.entries.map((entry) =>
        entry.provider === "hermes"
          ? {
              ...entry,
              mounts: [...(entry.mounts ?? []), { source: "../../outside", target: "/opt/escape" }],
            }
          : entry,
      ),
    };
    const result = createDeploymentPlan(resolveFixture(minimalRuntimeStack), profile);
    expect(result._tag).toBe("Failure");
    if (result._tag === "Failure") expect(result.failure.code).toBe("KL-PLN-009");
  });

  it("applies configuration-only bindings to the runtime service", () => {
    const resolved = resolveFixture(minimalRuntimeStack);
    const configOnlyProvider = asProvider("config-only");
    const configOnlyStack = {
      ...resolved,
      chosenBindings: [
        ...resolved.chosenBindings,
        {
          integration: configOnlyProvider,
          runtime: asProvider("hermes"),
          targetCapability: asCapability("agent-runtime"),
          bindingId: "config-only-binding",
          contributes: { configuration: { configOnly: { enabled: true } } },
        },
      ],
      normalizedConfiguration: {
        ...resolved.normalizedConfiguration,
        [configOnlyProvider]: { configOnly: { enabled: true } },
      },
    };
    const result = createDeploymentPlan(configOnlyStack, fixtureProfile);
    expect(result._tag).toBe("Success");
    if (result._tag === "Success") {
      expect(result.success.configurationDocuments[0]?.content).toContain("enabled: true");
    }
  });
});
