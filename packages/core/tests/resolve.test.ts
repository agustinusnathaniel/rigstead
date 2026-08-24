import { describe, expect, it } from "vite-plus/test";
import { UNRESOLVED_BINDING_CONFLICT_CODE, resolveStack } from "../src/resolve.ts";
import {
  catalog,
  makeBinding,
  makeDescriptor,
  makeSpec,
  missingCapabilityStack,
  supportedStack,
  unknownModelProviderStack,
  unknownProviderStack,
} from "./fixtures.ts";

describe("resolveStack — supported fixture", () => {
  const result = resolveStack(supportedStack, catalog);

  it("resolves successfully", () => {
    expect(result._tag).toBe("Success");
  });

  it("selects providers in deterministic spec order", () => {
    if (result._tag !== "Success") throw new Error("expected success");
    expect(result.success.selectedProviders).toEqual([
      "hermes",
      "mnemosyne",
      "telegram",
      "hermes-webui",
    ]);
  });

  it("carries the stack name and model credential as a required secret", () => {
    if (result._tag !== "Success") throw new Error("expected success");
    expect(result.success.stackName).toBe("personal-agent");
    expect(result.success.requiredSecrets).toEqual([{ environment: "OPENROUTER_API_KEY" }]);
  });

  it("produces a conflict-free deployment-neutral stack", () => {
    if (result._tag !== "Success") throw new Error("expected success");
    expect(result.success.unresolvedConflicts).toEqual([]);
    expect(result.success.warnings).toEqual([]);
  });
});

describe("resolveStack — unknown provider reference fixture", () => {
  const result = resolveStack(unknownProviderStack, catalog);

  it("fails instead of silently skipping the reference", () => {
    expect(result._tag).toBe("Failure");
  });

  it("reports the stable KL-RES-001 diagnostic with exact identity", () => {
    if (result._tag !== "Failure") throw new Error("expected failure");
    const error = result.failure;
    expect(error._tag).toBe("UnknownProviderReference");
    expect(error.code).toBe("KL-RES-001");
    if (error._tag !== "UnknownProviderReference") return;
    expect(error.providerId).toBe("ghost-ui");
    expect(error.path).toBe("spec.interfaces[0].provider");
    expect(error.message).toBe(
      'Provider "ghost-ui" referenced at "spec.interfaces[0].provider" is not present in the catalog.',
    );
  });
});

describe("resolveStack — missing capability fixture", () => {
  const result = resolveStack(missingCapabilityStack, catalog);

  it("fails instead of resolving partially", () => {
    expect(result._tag).toBe("Failure");
  });

  it("reports the stable KL-RES-002 diagnostic with exact identity", () => {
    if (result._tag !== "Failure") throw new Error("expected failure");
    const error = result.failure;
    expect(error._tag).toBe("UnsatisfiedCapability");
    expect(error.code).toBe("KL-RES-002");
    if (error._tag !== "UnsatisfiedCapability") return;
    expect(error.providerId).toBe("openclaw-bridge");
    expect(error.capability).toBe("persistent-plugin-directory");
    expect(error.path).toBe("spec.interfaces[0].provider");
  });
});

describe("resolveStack — model provider validation", () => {
  it("accepts the supported fixture whose model provider is curated", () => {
    const result = resolveStack(supportedStack, catalog);
    expect(result._tag).toBe("Success");
  });

  it("fails an unknown model provider with the stable KL-RES-003 diagnostic", () => {
    const result = resolveStack(unknownModelProviderStack, catalog);
    expect(result._tag).toBe("Failure");
    if (result._tag !== "Failure") return;
    const error = result.failure;
    expect(error._tag).toBe("UnknownModelProvider");
    expect(error.code).toBe("KL-RES-003");
    if (error._tag !== "UnknownModelProvider") return;
    expect(error.providerId).toBe("ghost-gpt");
    expect(error.path).toBe("spec.model.provider");
    expect(error.message).toBe(
      'Model provider "ghost-gpt" referenced at "spec.model.provider" is not present in the catalog.',
    );
  });

  it("does not require a model provider when spec.model is absent", () => {
    const result = resolveStack(
      {
        ...supportedStack,
        spec: { ...supportedStack.spec, model: undefined },
      },
      catalog.filter((descriptor) => descriptor.id !== "openrouter"),
    );
    expect(result._tag).toBe("Success");
  });
});

/** Minimal synthetic service descriptor for dependency-expansion fixtures. */
const serviceDescriptor = (id: string, providesCapabilities: Array<string>) =>
  makeDescriptor({
    id,
    kind: "service",
    displayName: id,
    description: "",
    status: "supported",
    providesCapabilities,
    requiresCapabilities: [],
    documentationReferences: [],
  });

/** Minimal synthetic binding: optionally contributes dependencies. */
const depBinding = (id: string, provider: string, dependencies?: Array<string>) =>
  makeBinding({
    id,
    provider,
    kind: "native",
    targetCapability: "agent-runtime",
    ...(dependencies === undefined ? {} : { contributes: { dependencies } }),
  });

describe("resolveStack — transitive dependency expansion", () => {
  // Diamond over one capability: webui -> [left, right]; left -> [shared];
  // right -> [shared]. Every binding targets `agent-runtime`, which Hermes
  // supplies, so nothing dangles and all three bindings are chosen.
  const leftService = serviceDescriptor("left-service", []);
  const rightService = serviceDescriptor("right-service", []);
  const sharedService = serviceDescriptor("shared", []);
  const diamondCatalog = [...catalog, leftService, rightService, sharedService];
  const diamondBindings = [
    depBinding("webui-deps", "hermes-webui", ["left-service", "right-service"]),
    depBinding("left-dep", "left-service", ["shared"]),
    depBinding("right-dep", "right-service", ["shared"]),
  ];
  const diamondStack = makeSpec({
    apiVersion: "klyro.dev/v1alpha1",
    kind: "AgentStack",
    metadata: { name: "diamond-agent" },
    spec: {
      runtime: { provider: "hermes" },
      interfaces: [{ provider: "hermes-webui" }],
      deployment: { renderer: "compose" },
    },
  });

  it("expands a diamond without duplicates, in first-discovery order", () => {
    const result = resolveStack(diamondStack, diamondCatalog, diamondBindings);
    if (result._tag !== "Success") throw new Error("expected success");
    expect(result.success.transitiveDependencies).toEqual([
      "left-service",
      "right-service",
      "shared",
    ]);
  });

  it("is deterministic across repeated runs", () => {
    const first = resolveStack(diamondStack, diamondCatalog, diamondBindings);
    const second = resolveStack(diamondStack, diamondCatalog, diamondBindings);
    if (first._tag !== "Success" || second._tag !== "Success") {
      throw new Error("expected success");
    }
    expect(second.success.transitiveDependencies).toEqual(first.success.transitiveDependencies);
  });

  it("excludes dependencies that are already explicitly selected", () => {
    const result = resolveStack(
      diamondStack,
      [...diamondCatalog, serviceDescriptor("extra", [])],
      [depBinding("webui-deps-hermes", "hermes-webui", ["hermes", "mnemosyne"])],
    );
    if (result._tag !== "Success") throw new Error("expected success");
    // `hermes` is selected and excluded; `mnemosyne` is not selected and is
    // added as a transitive dependency.
    expect(result.success.transitiveDependencies).toEqual(["mnemosyne"]);
  });

  it("terminates on cycles among discovered dependencies instead of looping forever", () => {
    const yService = serviceDescriptor("y-service", []);
    const zService = serviceDescriptor("z-service", []);
    const cycleBindings = [
      depBinding("x-binds-runtime", "x-integration", ["y-service"]),
      depBinding("y-dep", "y-service", ["z-service"]),
      depBinding("z-dep", "z-service", ["y-service"]),
    ];
    const xIntegration = makeDescriptor({
      id: "x-integration",
      kind: "integration",
      displayName: "X",
      description: "",
      status: "supported",
      providesCapabilities: [],
      requiresCapabilities: ["agent-runtime"],
      documentationReferences: [],
    });
    const cycleStack = makeSpec({
      apiVersion: "klyro.dev/v1alpha1",
      kind: "AgentStack",
      metadata: { name: "cycle-agent" },
      spec: {
        runtime: { provider: "hermes" },
        interfaces: [{ provider: "x-integration" }],
        deployment: { renderer: "compose" },
      },
    });
    const result = resolveStack(
      cycleStack,
      [...catalog, xIntegration, yService, zService],
      [...cycleBindings, depBinding("y-extra", "y-service")],
    );
    if (result._tag !== "Success") throw new Error("expected success");
    // y -> z -> y would loop forever without the visited set.
    expect(result.success.transitiveDependencies).toEqual(["y-service", "z-service"]);
  });

  it("fails loudly when a contributed dependency is absent from the catalog (KL-RES-005)", () => {
    const ghostBindings = [depBinding("webui-ghost-dep", "hermes-webui", ["ghost-service"])];
    const result = resolveStack(diamondStack, catalog, ghostBindings);
    expect(result._tag).toBe("Failure");
    if (result._tag !== "Failure") return;
    const error = result.failure;
    expect(error._tag).toBe("UnknownDependencyReference");
    expect(error.code).toBe("KL-RES-005");
    if (error._tag !== "UnknownDependencyReference") return;
    expect(error.providerId).toBe("ghost-service");
    expect(error.sourceBindingId).toBe("webui-ghost-dep");
    expect(error.path).toBe("bindings.webui-ghost-dep.contributes.dependencies");
    expect(error.message).toContain('"webui-ghost-dep"');
  });
});

describe("resolveStack — unresolved binding conflicts", () => {
  // Mnemosyne's binding targets `hermes-memory-provider`; with a runtime that
  // does not supply that capability, the binding can attach to nothing.
  const foreignRuntime = makeDescriptor({
    id: "other-runtime",
    kind: "runtime",
    displayName: "Other Runtime",
    description: "",
    status: "experimental",
    providesCapabilities: ["agent-runtime"],
    requiresCapabilities: [],
    documentationReferences: [],
  });
  const mnemosyneBinding = makeBinding({
    id: "mnemosyne-native",
    provider: "mnemosyne",
    kind: "native",
    targetCapability: "hermes-memory-provider",
  });
  const foreignRuntimeStack = makeSpec({
    apiVersion: "klyro.dev/v1alpha1",
    kind: "AgentStack",
    metadata: { name: "foreign-runtime-agent" },
    spec: {
      runtime: { provider: "other-runtime" },
      memory: { provider: "mnemosyne" },
      interfaces: [],
      deployment: { renderer: "compose" },
    },
  });
  const foreignRuntimeCatalog = [...catalog, foreignRuntime];

  it("records a dangling binding as an unresolved conflict instead of skipping it", () => {
    const result = resolveStack(foreignRuntimeStack, foreignRuntimeCatalog, [mnemosyneBinding]);
    if (result._tag !== "Success") throw new Error("expected success with recorded conflict");
    expect(result.success.unresolvedConflicts).toHaveLength(1);
    const conflict = result.success.unresolvedConflicts[0];
    expect(conflict.code).toBe(UNRESOLVED_BINDING_CONFLICT_CODE);
    expect(conflict.providers).toEqual(["mnemosyne"]);
    expect(conflict.message).toContain("mnemosyne-native");
    expect(conflict.message).toContain("hermes-memory-provider");
  });

  it("never chooses a binding whose target capability nobody supplies", () => {
    const result = resolveStack(foreignRuntimeStack, foreignRuntimeCatalog, [mnemosyneBinding]);
    if (result._tag !== "Success") throw new Error("expected success with recorded conflict");
    expect(result.success.chosenBindings).toEqual([]);
  });

  it("deduplicates dangling records for repeated identical bindings", () => {
    const duplicate = makeBinding({
      id: "mnemosyne-native-duplicate",
      provider: "mnemosyne",
      kind: "native",
      targetCapability: "hermes-memory-provider",
    });
    const result = resolveStack(foreignRuntimeStack, foreignRuntimeCatalog, [
      mnemosyneBinding,
      duplicate,
    ]);
    if (result._tag !== "Success") throw new Error("expected success with recorded conflict");
    expect(result.success.unresolvedConflicts).toHaveLength(1);
  });

  it("ignores bindings of unselected providers entirely (no false conflicts)", () => {
    const result = resolveStack(
      { ...supportedStack, spec: { ...supportedStack.spec, memory: undefined } },
      catalog,
      [mnemosyneBinding],
    );
    if (result._tag !== "Success") throw new Error("expected success");
    expect(result.success.unresolvedConflicts).toEqual([]);
  });

  it("treats a dropped self-binding as resolved, not warned or conflicted (ADR-0004)", () => {
    const builtinMemoryBinding = makeBinding({
      id: "hermes-builtin-memory",
      provider: "hermes",
      kind: "native",
      targetCapability: "hermes-memory-provider",
      contributes: { warnings: ["builtin memory warning"] },
    });
    const externalMemoryBinding = makeBinding({
      id: "mnemosyne-native",
      provider: "mnemosyne",
      kind: "native",
      targetCapability: "hermes-memory-provider",
    });
    const result = resolveStack(supportedStack, catalog, [
      builtinMemoryBinding,
      externalMemoryBinding,
    ]);
    if (result._tag !== "Success") throw new Error("expected success");
    expect(result.success.chosenBindings.map((chosen) => chosen.bindingId)).toEqual([
      "mnemosyne-native",
    ]);
    // The dropped self-binding contributes no warnings or conflicts.
    expect(result.success.warnings).toEqual([]);
    expect(result.success.unresolvedConflicts).toEqual([]);
  });
});

describe("resolveStack — normalized configuration and warnings", () => {
  const configBindings = [
    makeBinding({
      id: "mnemosyne-native",
      provider: "mnemosyne",
      kind: "native",
      targetCapability: "hermes-memory-provider",
      contributes: {
        configuration: { image: "ghcr.io/klyro/mnemosyne:v0.1.0", internalPort: 8475 },
        warnings: ["memory volume warning"],
      },
    }),
    makeBinding({
      id: "telegram-gateway-native",
      provider: "telegram",
      kind: "native",
      targetCapability: "agent-runtime",
      contributes: {
        configuration: { image: "ghcr.io/klyro/telegram-gateway:v0.1.0" },
        warnings: ["token warning", "memory volume warning"],
      },
    }),
  ];

  it("keys configuration contributions by contributing provider", () => {
    const result = resolveStack(supportedStack, catalog, configBindings);
    if (result._tag !== "Success") throw new Error("expected success");
    expect(Object.keys(result.success.normalizedConfiguration)).toEqual(["mnemosyne", "telegram"]);
    expect(result.success.normalizedConfiguration["mnemosyne"]).toEqual({
      image: "ghcr.io/klyro/mnemosyne:v0.1.0",
      internalPort: 8475,
    });
  });

  it("merges later contributions of one provider over earlier ones deterministically", () => {
    const layeredBindings = [
      configBindings[0],
      makeBinding({
        id: "mnemosyne-secondary",
        provider: "mnemosyne",
        kind: "native",
        targetCapability: "persistent-memory",
        contributes: {
          configuration: { internalPort: 9999, storageEngine: "sqlite" },
        },
      }),
    ];
    const result = resolveStack(supportedStack, catalog, layeredBindings);
    if (result._tag !== "Success") throw new Error("expected success");
    expect(result.success.normalizedConfiguration["mnemosyne"]).toEqual({
      image: "ghcr.io/klyro/mnemosyne:v0.1.0",
      internalPort: 9999,
      storageEngine: "sqlite",
    });
  });

  it("propagates binding warnings deduplicated in chosen order", () => {
    const result = resolveStack(supportedStack, catalog, configBindings);
    if (result._tag !== "Success") throw new Error("expected success");
    expect(result.success.warnings).toEqual(["memory volume warning", "token warning"]);
  });

  it("leaves configuration, warnings, and dependencies empty without bindings", () => {
    const result = resolveStack(supportedStack, catalog);
    if (result._tag !== "Success") throw new Error("expected success");
    expect(result.success.normalizedConfiguration).toEqual({});
    expect(result.success.warnings).toEqual([]);
    expect(result.success.transitiveDependencies).toEqual([]);
  });
});
