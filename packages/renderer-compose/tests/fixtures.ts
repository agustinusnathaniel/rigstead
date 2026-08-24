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
import { type ComposeDeploymentProfile } from "#model/profile.ts";
import { createDeploymentPlan } from "#plan/create-deployment-plan.ts";
import { renderArtifacts, decodeBase64Text } from "#render/render-artifacts.ts";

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
        configuration: {
          memory: { memory_enabled: true, user_profile_enabled: true },
          tool_loop_guardrails: { hard_stop_enabled: true },
        },
        services: ["hermes"],
        warnings: [
          "Hermes stores configuration, sessions, credentials, skills, and built-in memory " +
            "on the hermes-data volume; deleting that volume permanently removes agent state.",
        ],
      },
    },
  ],
};

const mnemosyneEntry = {
  descriptor: {
    id: "mnemosyne",
    kind: "service",
    displayName: "Mnemosyne",
    description: "Native persistent-memory plugin.",
    status: "supported",
    providesCapabilities: ["persistent-memory"],
    requiresCapabilities: ["agent-runtime"],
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
          memory: {
            provider: "mnemosyne",
            mnemosyne: { auto_sleep: true, sleep_threshold: 20 },
          },
        },
        services: ["hermes"],
        warnings: [
          "The first start downloads pinned Mnemosyne packages and local embedding support; " +
            "allow outbound package access and at least 2 GB of free memory.",
          "Mnemosyne data and its persistent plugin venv live on hermes-data; deleting the " +
            "volume erases long-term memory and requires reinstalling the plugin.",
        ],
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
        services: ["hermes"],
        environmentRequirements: [
          { name: "TELEGRAM_BOT_TOKEN", secret: true },
          { name: "TELEGRAM_ALLOWED_USERS" },
        ],
        warnings: [
          "The bot token grants full control of the Telegram bot; keep it in the ignored .env " +
            "file and never commit it.",
          "TELEGRAM_ALLOWED_USERS must contain trusted numeric Telegram user IDs; never use a " +
            "wildcard for an internet-reachable bot.",
        ],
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
        services: ["hermes"],
        environmentRequirements: [
          { name: "HERMES_DASHBOARD_BASIC_AUTH_USERNAME" },
          { name: "HERMES_DASHBOARD_BASIC_AUTH_PASSWORD", secret: true },
          { name: "HERMES_DASHBOARD_BASIC_AUTH_SECRET", secret: true },
          { name: "API_SERVER_KEY", secret: true },
        ],
        warnings: [
          "The generated dashboard uses Hermes' username/password gate and is intended for a " +
            "trusted LAN or VPN. Use Hermes' OAuth provider before exposing it publicly.",
          "Set HERMES_DASHBOARD_BASIC_AUTH_SECRET to at least 32 random bytes (for example, " +
            "generate it with `openssl rand -base64 32`) so login sessions survive restarts.",
          "Set API_SERVER_KEY to at least 8 random characters (for example, generate it with " +
            "`openssl rand -hex 32`) before exposing port 8642.",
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
      image:
        "nousresearch/hermes-agent:v2026.8.18@sha256:22e37bb4ed1b0f50cb6bd991dca7ecacd6c9f29df9b4a20fc989d32bc763ccf6",
      command: ["gateway", "run"],
      restart: "unless-stopped",
      mounts: [{ source: "hermes-data", target: "/opt/data" }],
      configuration: {
        path: "config/hermes/config.yaml",
        target: "/opt/data/config.yaml",
        format: "yaml",
        defaults: {
          memory: { memory_enabled: true, user_profile_enabled: true },
          tool_loop_guardrails: { hard_stop_enabled: true },
        },
      },
      operationalNotes: [
        "Hermes configuration, credentials, sessions, skills, and memory live on the " +
          "hermes-data volume. Back it up; deleting the volume permanently removes agent state.",
      ],
    },
    {
      provider: "mnemosyne",
      service: "hermes",
      image:
        "nousresearch/hermes-agent:v2026.8.18@sha256:22e37bb4ed1b0f50cb6bd991dca7ecacd6c9f29df9b4a20fc989d32bc763ccf6",
      commandOverride: [
        "/bin/sh",
        "-lc",
        [
          "set -eu",
          'VENV="/opt/data/venvs/mnemosyne"',
          'if [ ! -x "$$VENV/bin/python" ] || ! "$$VENV/bin/python" -c \'import importlib.metadata as m; raise SystemExit(0 if m.version("mnemosyne-memory") == "3.15.1" and m.version("mnemosyne-hermes") == "0.5.0" else 1)\'; then',
          '  /opt/hermes/.venv/bin/python -m venv "$$VENV"',
          '  "$$VENV/bin/python" -m pip install --disable-pip-version-check --upgrade "mnemosyne-memory[embeddings]==3.15.1" "mnemosyne-hermes==0.5.0"',
          "fi",
          'if [ ! -f "/opt/data/plugins/mnemosyne/mnemosyne-wrapper.json" ]; then',
          '  HERMES_HOME=/opt/data "$$VENV/bin/mnemosyne-hermes" install --mode wrapper --python "$$VENV/bin/python"',
          "fi",
          'HERMES_HOME=/opt/data "$$VENV/bin/mnemosyne-hermes" status',
          "exec hermes gateway run",
        ].join("\n"),
      ],
      environment: [
        { name: "MNEMOSYNE_HOST_LLM_ENABLED", value: "true" },
        { name: "MNEMOSYNE_LLM_ENABLED", value: "true" },
      ],
    },
    {
      provider: "telegram",
      service: "hermes",
      image:
        "nousresearch/hermes-agent:v2026.8.18@sha256:22e37bb4ed1b0f50cb6bd991dca7ecacd6c9f29df9b4a20fc989d32bc763ccf6",
    },
    {
      provider: "hermes-webui",
      service: "hermes",
      image:
        "nousresearch/hermes-agent:v2026.8.18@sha256:22e37bb4ed1b0f50cb6bd991dca7ecacd6c9f29df9b4a20fc989d32bc763ccf6",
      ports: [
        { container: 8642, host: 8642 },
        { container: 9119, host: 9119 },
      ],
      environment: [
        { name: "API_SERVER_ENABLED", value: "true" },
        { name: "API_SERVER_HOST", value: "0.0.0.0" },
        { name: "HERMES_DASHBOARD", value: "1" },
        { name: "HERMES_DASHBOARD_HOST", value: "0.0.0.0" },
      ],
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
