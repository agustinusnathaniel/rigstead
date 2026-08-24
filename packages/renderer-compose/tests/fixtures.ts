/**
 * Version-controlled golden-test fixtures (PRD "Evaluation Strategy").
 *
 * The fixture catalog mirrors the curated v0.1 entries as plain data decoded
 * through the canonical `@klyro/core` schemas — `@klyro/renderer-compose`
 * depends on core only (PRD dependency direction), so the curated catalog is
 * mirrored here exactly like `platform-node` tests inject fixture catalogs.
 *
 * Golden pipeline under test:
 *
 *     StackSpec -> resolveStack -> createDeploymentPlan -> renderArtifacts
 */
import { decodeUnknownResult } from "@klyro/core/schema/parse";
import { Binding } from "@klyro/core/schema/binding";
import { ProviderDescriptor } from "@klyro/core/schema/provider";
import { StackSpec } from "@klyro/core/schema/stack-spec";
import { resolveStack } from "@klyro/core/resolve";
import type { ResolvedStack } from "@klyro/core/schema/resolved-stack";
import type { Binding as BindingType } from "@klyro/core/schema/binding";
import type { ProviderDescriptor as ProviderDescriptorType } from "@klyro/core/schema/provider";
import type { StackSpec as StackSpecType } from "@klyro/core/schema/stack-spec";
import { type ComposeDeploymentProfile } from "../src/model/profile.ts";
import { createDeploymentPlan } from "../src/plan/create-deployment-plan.ts";
import { renderArtifacts, decodeBase64Text } from "../src/render/render-artifacts.ts";

const decodeDescriptor = decodeUnknownResult(ProviderDescriptor);
const decodeBinding = decodeUnknownResult(Binding);
const decodeSpec = decodeUnknownResult(StackSpec);

function descriptor(input: unknown): ProviderDescriptorType {
  const result = decodeDescriptor(input);
  if (result._tag !== "Success") throw new Error("invalid descriptor fixture");
  return result.success;
}

function binding(input: unknown): BindingType {
  const result = decodeBinding(input);
  if (result._tag !== "Success") throw new Error("invalid binding fixture");
  return result.success;
}

function spec(input: unknown): StackSpecType {
  const result = decodeSpec(input);
  if (result._tag !== "Success") throw new Error("invalid stack fixture");
  return result.success;
}

/* ------------------------- catalog mirror ------------------------- */

const hermesEntry = {
  descriptor: {
    id: "hermes",
    kind: "runtime",
    displayName: "Hermes",
    description: "Self-hostable agent runtime.",
    status: "supported",
    providesCapabilities: ["agent-runtime", "hermes-memory-provider"],
    requiresCapabilities: [],
    documentationReferences: ["https://klyro.dev/providers/hermes"],
  },
  bindings: [
    {
      id: "hermes-builtin-memory",
      provider: "hermes",
      kind: "native",
      targetCapability: "hermes-memory-provider",
      contributes: {
        configuration: { memoryBackend: "builtin", storagePath: "/data/memory" },
        services: ["hermes"],
        mounts: [{ source: "hermes-data", target: "/data" }],
      },
    },
  ],
};

const mnemosyneEntry = {
  descriptor: {
    id: "mnemosyne",
    kind: "service",
    displayName: "Mnemosyne",
    description: "Persistent memory service.",
    status: "supported",
    providesCapabilities: ["persistent-memory"],
    requiresCapabilities: [],
    documentationReferences: ["https://klyro.dev/providers/mnemosyne"],
  },
  bindings: [
    {
      id: "mnemosyne-native",
      provider: "mnemosyne",
      kind: "native",
      targetCapability: "hermes-memory-provider",
      contributes: {
        configuration: {
          image: "ghcr.io/klyro/mnemosyne:v0.1.0",
          internalPort: 8475,
          storageEngine: "sqlite",
        },
        services: ["mnemosyne"],
        environmentRequirements: [{ name: "MNEMOSYNE_LOG_LEVEL" }],
        mounts: [{ source: "mnemosyne-data", target: "/data" }],
      },
    },
  ],
};

const telegramEntry = {
  descriptor: {
    id: "telegram",
    kind: "integration",
    displayName: "Telegram",
    description: "Telegram bot gateway.",
    status: "supported",
    providesCapabilities: ["telegram-gateway"],
    requiresCapabilities: ["agent-runtime"],
    documentationReferences: ["https://klyro.dev/providers/telegram"],
  },
  bindings: [
    {
      id: "telegram-gateway-native",
      provider: "telegram",
      kind: "native",
      targetCapability: "agent-runtime",
      contributes: {
        configuration: {
          image: "ghcr.io/klyro/telegram-gateway:v0.1.0",
          pollIntervalSeconds: 5,
        },
        services: ["telegram-gateway"],
        environmentRequirements: [{ name: "TELEGRAM_BOT_TOKEN", secret: true }],
      },
    },
  ],
};

const hermesWebuiEntry = {
  descriptor: {
    id: "hermes-webui",
    kind: "integration",
    displayName: "Hermes WebUI",
    description: "Hermes-compatible web interface.",
    status: "supported",
    providesCapabilities: ["http-agent-api"],
    requiresCapabilities: ["agent-runtime", "hermes-memory-provider"],
    documentationReferences: ["https://klyro.dev/providers/hermes-webui"],
  },
  bindings: [
    {
      id: "hermes-webui-native",
      provider: "hermes-webui",
      kind: "native",
      targetCapability: "agent-runtime",
      contributes: {
        dependencies: ["hermes"],
        configuration: {
          image: "ghcr.io/klyro/hermes-webui:v0.1.0",
          port: 3000,
          apiBaseUrl: "http://hermes:8080",
        },
        services: ["hermes-webui"],
        mounts: [
          { source: "./config/integrations/hermes-webui", target: "/config", readOnly: true },
        ],
      },
    },
  ],
};

const openrouterEntry = {
  descriptor: {
    id: "openrouter",
    kind: "service",
    displayName: "OpenRouter",
    description: "External hosted model API used as Hermes' model provider.",
    status: "supported",
    providesCapabilities: ["model-access"],
    requiresCapabilities: [],
    documentationReferences: ["https://openrouter.ai/docs"],
  },
};

/** Mirror of the curated catalog in curation order (descriptors + bindings). */
export const fixtureDescriptors = [
  hermesEntry.descriptor,
  mnemosyneEntry.descriptor,
  telegramEntry.descriptor,
  hermesWebuiEntry.descriptor,
  openrouterEntry.descriptor,
].map(descriptor);

export const fixtureBindings = [
  ...hermesEntry.bindings,
  ...mnemosyneEntry.bindings,
  ...telegramEntry.bindings,
  ...hermesWebuiEntry.bindings,
].map(binding);

/* --------------------------- stack specs -------------------------- */

/**
 * Golden fixture 1: minimal runtime-only stack. Built-in Hermes memory is the
 * kept self-binding fallback (ADR-0004); no secrets are required.
 */
export const minimalRuntimeStack = spec({
  apiVersion: "klyro.dev/v1alpha1",
  kind: "AgentStack",
  metadata: { name: "minimal-agent" },
  spec: {
    runtime: { provider: "hermes" },
    interfaces: [],
    deployment: { renderer: "compose" },
  },
});

/**
 * Golden fixture 2: the flagship full v0.1 stack — hermes + mnemosyne +
 * telegram + webui + openrouter model access.
 */
export const fullStackStack = spec({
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
});

/**
 * Deployment profile under test: a test-owned mirror of the curated v0.1
 * profile (the real one ships from `@klyro/catalog` per ADR-0005 IMP-003;
 * this package's tests stay self-contained). Entries are byte-identical to
 * the curated data so the committed goldens remain the reviewed baseline.
 */
export const fixtureProfile: ComposeDeploymentProfile = {
  entries: [
    {
      provider: "hermes",
      service: "hermes",
      image: "ghcr.io/klyro/hermes:v0.1.0",
      ports: [{ container: 8080, host: 8080 }],
    },
    {
      provider: "mnemosyne",
      service: "mnemosyne",
      image: "ghcr.io/klyro/mnemosyne:v0.1.0",
    },
    {
      provider: "telegram",
      service: "telegram-gateway",
      image: "ghcr.io/klyro/telegram-gateway:v0.1.0",
    },
    {
      provider: "hermes-webui",
      service: "hermes-webui",
      image: "ghcr.io/klyro/hermes-webui:v0.1.0",
      ports: [{ container: 3000, host: 3000 }],
    },
  ],
};

/* ------------------------ golden pipeline ------------------------- */

/** Resolve a fixture stack against the fixture catalog (pure resolver). */
export function resolveFixture(specValue: StackSpecType): ResolvedStack {
  const result = resolveStack(specValue, fixtureDescriptors, fixtureBindings);
  if (result._tag === "Failure") {
    throw new Error(`fixture failed to resolve: ${result.failure.code} ${result.failure.message}`);
  }
  return result.success;
}

/** Full pure pipeline: spec -> resolved -> plan -> rendered ArtifactSet. */
export function generateArtifacts(
  specValue: StackSpecType,
): Array<{ path: string; content: string }> {
  const resolved = resolveFixture(specValue);
  if (resolved.unresolvedConflicts.length > 0) {
    throw new Error("fixture must not carry unresolved conflicts");
  }
  const planned = createDeploymentPlan(resolved, fixtureProfile);
  if (planned._tag === "Failure") throw new Error(`planning failed: ${planned.failure.message}`);
  const rendered = renderArtifacts(planned.success);
  if (rendered._tag === "Failure") throw new Error(`rendering failed: ${rendered.failure.message}`);
  return rendered.success.artifacts.map((artifact) => ({
    path: artifact.path,
    content: decodeBase64Text(artifact.content),
  }));
}
