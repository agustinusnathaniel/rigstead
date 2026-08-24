import { describe, expect, it } from "vite-plus/test";
import { UNRESOLVED_BINDING_CONFLICT_CODE, resolveStack } from "#resolve.ts";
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

const selectedStackBindings = [
  makeBinding({
    id: "mnemosyne-test-binding",
    provider: "mnemosyne",
    kind: "native",
    targetCapability: "hermes-memory-provider",
  }),
  makeBinding({
    id: "telegram-selected-binding",
    provider: "telegram",
    kind: "native",
    targetCapability: "agent-runtime",
  }),
  makeBinding({
    id: "webui-selected-binding",
    provider: "hermes-webui",
    kind: "native",
    targetCapability: "agent-runtime",
  }),
];

describe("resolveStack — supported fixture", () => {
  const result = resolveStack(supportedStack, catalog, selectedStackBindings);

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

  it("preserves the explicit model selection for downstream renderers", () => {
    if (result._tag !== "Success") throw new Error("expected success");
    expect(result.success.model).toEqual(supportedStack.spec.model);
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
    const result = resolveStack(supportedStack, catalog, selectedStackBindings);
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

  it("fails a known provider that lacks model-access with KL-RES-009", () => {
    const result = resolveStack(
      makeSpec({
        apiVersion: "klyro.dev/v1alpha1",
        kind: "AgentStack",
        metadata: { name: "invalid-model-provider" },
        spec: {
          runtime: { provider: "hermes" },
          interfaces: [],
          model: {
            provider: "mnemosyne",
            model: "not-a-model",
            credential: { environment: "MNEMOSYNE_API_KEY" },
          },
          deployment: { renderer: "compose" },
        },
      }),
      catalog,
    );
    expect(result._tag).toBe("Failure");
    if (result._tag !== "Failure") return;
    expect(result.failure).toMatchObject({
      _tag: "ModelCapabilityMissing",
      code: "KL-RES-009",
      path: "spec.model.provider",
      providerId: "mnemosyne",
      capability: "model-access",
    });
  });

  it("does not require a model provider when spec.model is absent", () => {
    const result = resolveStack(
      {
        ...supportedStack,
        spec: { ...supportedStack.spec, model: undefined },
      },
      catalog.filter((descriptor) => descriptor.id !== "openrouter"),
      selectedStackBindings,
    );
    expect(result._tag).toBe("Success");
  });
});

describe("resolveStack — provider slot and binding semantics", () => {
  it("rejects a service selected in the runtime slot with KL-RES-006", () => {
    const result = resolveStack(
      makeSpec({
        ...supportedStack,
        spec: {
          ...supportedStack.spec,
          runtime: { provider: "openrouter" },
          memory: undefined,
          interfaces: [],
          model: undefined,
        },
      }),
      catalog,
    );
    expect(result._tag).toBe("Failure");
    if (result._tag !== "Failure") return;
    expect(result.failure).toMatchObject({
      _tag: "ProviderRoleMismatch",
      code: "KL-RES-006",
      path: "spec.runtime.provider",
      providerId: "openrouter",
      slot: "runtime",
      expectedKind: "runtime",
      actualKind: "service",
    });
  });

  it("rejects a selected memory provider with no applicable binding (KL-RES-007)", () => {
    const builtinMemoryBinding = makeBinding({
      id: "hermes-builtin-memory-for-no-op",
      provider: "hermes",
      kind: "native",
      targetCapability: "hermes-memory-provider",
    });
    const result = resolveStack(
      makeSpec({
        ...supportedStack,
        spec: {
          ...supportedStack.spec,
          memory: { provider: "openrouter" },
          interfaces: [],
          model: undefined,
        },
      }),
      catalog,
      [builtinMemoryBinding],
    );
    expect(result._tag).toBe("Failure");
    if (result._tag !== "Failure") return;
    expect(result.failure).toMatchObject({
      _tag: "ProviderBindingUnavailable",
      code: "KL-RES-007",
      path: "spec.memory.provider",
      providerId: "openrouter",
      slot: "memory",
      runtimeProvider: "hermes",
    });
  });

  it("rejects a selected interface provider with no applicable binding (KL-RES-007)", () => {
    const builtinMemoryBinding = makeBinding({
      id: "hermes-builtin-memory-for-interface-no-op",
      provider: "hermes",
      kind: "native",
      targetCapability: "hermes-memory-provider",
    });
    const result = resolveStack(
      makeSpec({
        ...supportedStack,
        spec: {
          ...supportedStack.spec,
          memory: undefined,
          interfaces: [{ provider: "telegram" }],
          model: undefined,
        },
      }),
      catalog,
      [builtinMemoryBinding],
    );
    expect(result._tag).toBe("Failure");
    if (result._tag !== "Failure") return;
    expect(result.failure).toMatchObject({
      _tag: "ProviderBindingUnavailable",
      code: "KL-RES-007",
      path: "spec.interfaces[0].provider",
      providerId: "telegram",
      slot: "interface",
      runtimeProvider: "hermes",
    });
  });
});

/** Minimal synthetic service descriptor for dependency-expansion fixtures. */
const serviceDescriptor = (
  id: string,
  providesCapabilities: Array<string>,
  requiresCapabilities: Array<string> = [],
) =>
  makeDescriptor({
    id,
    kind: "service",
    displayName: id,
    description: "",
    status: "supported",
    providesCapabilities,
    requiresCapabilities,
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

// Minimal selected-interface bindings used when a test supplies a partial
// binding catalog. Production resolution receives the complete catalog; these
// fixtures keep the focused tests explicit about which selections are real.
const telegramBinding = depBinding("telegram-test-binding", "telegram");
const webuiBinding = depBinding("webui-test-binding", "hermes-webui");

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

  it("revisits earlier dependencies when a later sibling unlocks their binding", () => {
    const early = serviceDescriptor("early-service", []);
    const late = serviceDescriptor("late-capability-service", ["late-capability"]);
    const tail = serviceDescriptor("tail-service", []);
    const rootBinding = depBinding("webui-sibling-deps", "hermes-webui", [
      "early-service",
      "late-capability-service",
    ]);
    const unlockedBinding = makeBinding({
      id: "early-unlocked-by-late",
      provider: "early-service",
      kind: "native",
      targetCapability: "late-capability",
      contributes: { dependencies: ["tail-service"] },
    });

    const result = resolveStack(
      diamondStack,
      [...catalog, early, late, tail],
      [rootBinding, unlockedBinding],
    );
    if (result._tag !== "Success") throw new Error("expected success");
    expect(result.success.transitiveDependencies).toEqual([
      "early-service",
      "late-capability-service",
      "tail-service",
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

  it("fails when a discovered dependency requires an unavailable capability (KL-RES-008)", () => {
    const requiringService = serviceDescriptor(
      "dependency-requiring-capability",
      [],
      ["capability-not-supplied"],
    );
    const dependencyBinding = depBinding("webui-requiring-dependency", "hermes-webui", [
      "dependency-requiring-capability",
    ]);
    const result = resolveStack(
      diamondStack,
      [...diamondCatalog, requiringService],
      [dependencyBinding, webuiBinding],
    );
    expect(result._tag).toBe("Failure");
    if (result._tag !== "Failure") return;
    expect(result.failure).toMatchObject({
      _tag: "UnsatisfiedDependencyCapability",
      code: "KL-RES-008",
      path: "bindings.webui-requiring-dependency.contributes.dependencies",
      providerId: "dependency-requiring-capability",
      capability: "capability-not-supplied",
      sourceBindingId: "webui-requiring-dependency",
    });
  });

  it("materializes contributions from discovered provider bindings", () => {
    const dependentService = serviceDescriptor("dependent-service", ["dependent-capability"]);
    const rootBinding = makeBinding({
      id: "webui-with-dependent-service",
      provider: "hermes-webui",
      kind: "native",
      targetCapability: "agent-runtime",
      contributes: { dependencies: ["dependent-service"] },
    });
    const dependentBinding = makeBinding({
      id: "dependent-service-binding",
      provider: "dependent-service",
      kind: "native",
      targetCapability: "agent-runtime",
      contributes: {
        configuration: { dependent: { enabled: true } },
        environmentRequirements: [{ name: "DEPENDENT_SECRET", secret: true }],
        warnings: ["dependent service warning"],
      },
    });

    const result = resolveStack(
      diamondStack,
      [...catalog, dependentService],
      [rootBinding, dependentBinding],
    );
    if (result._tag !== "Success") throw new Error("expected success");
    expect(result.success.transitiveDependencies).toEqual(["dependent-service"]);
    expect(result.success.chosenBindings.map((binding) => binding.bindingId)).toContain(
      "dependent-service-binding",
    );
    expect(result.success.normalizedConfiguration["dependent-service"]).toEqual({
      dependent: { enabled: true },
    });
    expect(result.success.requiredSecrets).toEqual([{ environment: "DEPENDENT_SECRET" }]);
    expect(result.success.warnings).toEqual(["dependent service warning"]);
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
      [mnemosyneBinding, telegramBinding, webuiBinding],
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
      telegramBinding,
      webuiBinding,
    ]);
    if (result._tag !== "Success") throw new Error("expected success");
    expect(result.success.chosenBindings.map((chosen) => chosen.bindingId)).toEqual([
      "mnemosyne-native",
      "telegram-test-binding",
      "webui-test-binding",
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
    webuiBinding,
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
      telegramBinding,
      webuiBinding,
    ];
    const result = resolveStack(supportedStack, catalog, layeredBindings);
    if (result._tag !== "Success") throw new Error("expected success");
    expect(result.success.normalizedConfiguration["mnemosyne"]).toEqual({
      image: "ghcr.io/klyro/mnemosyne:v0.1.0",
      internalPort: 9999,
      storageEngine: "sqlite",
    });
  });

  it("deep-merges nested configuration contributions", () => {
    const nestedBindings = [
      makeBinding({
        id: "mnemosyne-nested-first",
        provider: "mnemosyne",
        kind: "native",
        targetCapability: "hermes-memory-provider",
        contributes: { configuration: { nested: { first: true } } },
      }),
      makeBinding({
        id: "mnemosyne-nested-second",
        provider: "mnemosyne",
        kind: "native",
        targetCapability: "persistent-memory",
        contributes: { configuration: { nested: { second: true } } },
      }),
    ];
    const result = resolveStack(supportedStack, catalog, [
      ...nestedBindings,
      telegramBinding,
      webuiBinding,
    ]);
    if (result._tag !== "Success") throw new Error("expected success");
    expect(result.success.normalizedConfiguration.mnemosyne).toEqual({
      nested: { first: true, second: true },
    });
  });

  it("propagates binding warnings deduplicated in chosen order", () => {
    const result = resolveStack(supportedStack, catalog, configBindings);
    if (result._tag !== "Success") throw new Error("expected success");
    expect(result.success.warnings).toEqual(["memory volume warning", "token warning"]);
  });

  it("leaves configuration, warnings, and dependencies empty without contributions", () => {
    const result = resolveStack(supportedStack, catalog, selectedStackBindings);
    if (result._tag !== "Success") throw new Error("expected success");
    expect(result.success.normalizedConfiguration).toEqual({});
    expect(result.success.warnings).toEqual([]);
    expect(result.success.transitiveDependencies).toEqual([]);
  });
});
