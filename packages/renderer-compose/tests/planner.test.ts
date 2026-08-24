/**
 * Planner unit tests: ResolvedStack + profile -> DeploymentPlan derivation
 * rules, ordering stability, env wiring attribution, and fail-loud behavior.
 * Pure — no Effect runtime, no filesystem.
 */
import { describe, expect, it } from "vite-plus/test";
import { createDeploymentPlan, type PlanError } from "../src/plan/create-deployment-plan.ts";
import { fixtureProfile } from "./fixtures.ts";
import { fullStackStack, minimalRuntimeStack, resolveFixture } from "./fixtures.ts";
import type { ProviderId } from "@klyro/core/schema/primitives";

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
    expect(plan.logicalServices[0].image).toBe("ghcr.io/klyro/hermes:v0.1.0");
  });

  it("keeps the built-in memory volume (self-binding fallback)", () => {
    expect(plan.volumes).toEqual([{ name: "hermes-data", mountPoint: "/data", service: "hermes" }]);
  });

  it("requires no environment variables", () => {
    expect(plan.environmentReferences).toEqual([]);
  });

  it("publishes the runtime API port with service attribution", () => {
    expect(plan.ports).toEqual([{ port: 8080, protocol: "tcp", service: "hermes" }]);
  });

  it("declares one stack-derived network and no relationships", () => {
    expect(plan.networks).toEqual([{ name: "minimal-agent-net" }]);
    expect(plan.startupRelationships).toEqual([]);
  });
});

describe("createDeploymentPlan — full v0.1 stack", () => {
  const { plan, resolved } = planOrFail("full");

  it("orders services runtime-first then binding claim order", () => {
    expect(plan.logicalServices.map((service) => service.name)).toEqual([
      "hermes",
      "mnemosyne",
      "telegram-gateway",
      "hermes-webui",
    ]);
  });

  it("attributes secrets to claiming services, model key to the runtime", () => {
    // OPENROUTER_API_KEY is unclaimed by bindings -> consumed by the runtime.
    // TELEGRAM_BOT_TOKEN is claimed by its contributing gateway service.
    expect(plan.environmentReferences).toEqual([
      { name: "OPENROUTER_API_KEY", secret: true, consumedBy: "hermes" },
      { name: "TELEGRAM_BOT_TOKEN", secret: true, consumedBy: "telegram-gateway" },
      { name: "MNEMOSYNE_LOG_LEVEL", secret: false, consumedBy: "mnemosyne" },
    ]);
  });

  it("carries named volumes and the read-only webui bind mount with owners", () => {
    expect(plan.volumes).toEqual([
      { name: "mnemosyne-data", mountPoint: "/data", service: "mnemosyne" },
      {
        name: "./config/integrations/hermes-webui",
        mountPoint: "/config",
        service: "hermes-webui",
        readOnly: true,
      },
    ]);
  });

  it("derives startup relationships from explicit dependency contributions", () => {
    expect(plan.startupRelationships).toEqual([{ service: "hermes-webui", dependsOn: "hermes" }]);
  });

  it("emits one configuration document per ./config bind mount", () => {
    expect(plan.configurationDocuments).toHaveLength(1);
    const document = plan.configurationDocuments[0];
    expect(document.path).toBe("config/integrations/hermes-webui/config.yaml");
    expect(document.format).toBe("yaml");
    expect(document.content).toContain("apiBaseUrl: http://hermes:8080");
    expect(document.content).not.toContain("image:");
    expect(document.content.startsWith("# klyro-managed-v1:")).toBe(true);
  });

  it("lists artifact intents mirroring the renderer emission order", () => {
    expect(plan.artifactIntents.map((intent) => intent.path)).toEqual([
      "compose.yaml",
      ".env.example",
      ".gitignore",
      "README.md",
      "config/integrations/hermes-webui/config.yaml",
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
});
