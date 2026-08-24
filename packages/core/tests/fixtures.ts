/**
 * Version-controlled compatibility fixtures for the pure resolver
 * (PRD "Evaluation Strategy"): supported specifications, unsupported
 * specifications, and the provider catalog they resolve against.
 *
 * Fixtures are plain data decoded through the canonical schemas, so tests
 * exercise exactly what production resolution receives.
 */
import { decodeUnknownResult } from "../src/schema/parse.ts";
import {
  ProviderDescriptor,
  type ProviderDescriptor as ProviderDescriptorType,
} from "../src/schema/provider.ts";
import { StackSpec, type StackSpec as StackSpecType } from "../src/schema/stack-spec.ts";

const decodeDescriptor = decodeUnknownResult(ProviderDescriptor);
const decodeSpec = decodeUnknownResult(StackSpec);

function descriptor(input: unknown): ProviderDescriptorType {
  const result = decodeDescriptor(input);
  if (result._tag !== "Success") {
    throw new Error(`invalid provider fixture: ${JSON.stringify(input)}`);
  }
  return result.success;
}

function spec(input: unknown): StackSpecType {
  const result = decodeSpec(input);
  if (result._tag !== "Success") {
    throw new Error(`invalid stack fixture: ${JSON.stringify(input)}`);
  }
  return result.success;
}

/** The v0.1 proof catalog: runtime + memory + two interfaces. */
export const hermes = descriptor({
  id: "hermes",
  kind: "runtime",
  displayName: "Hermes",
  description: "Agent runtime.",
  status: "supported",
  providesCapabilities: ["agent-runtime", "hermes-memory-provider"],
  requiresCapabilities: [],
  documentationReferences: ["https://klyro.dev/providers/hermes"],
});

export const mnemosyne = descriptor({
  id: "mnemosyne",
  kind: "service",
  displayName: "Mnemosyne",
  description: "Persistent memory service.",
  status: "supported",
  providesCapabilities: ["persistent-memory"],
  requiresCapabilities: [],
  documentationReferences: ["https://klyro.dev/providers/mnemosyne"],
});

export const telegram = descriptor({
  id: "telegram",
  kind: "integration",
  displayName: "Telegram",
  description: "Telegram gateway integration.",
  status: "supported",
  providesCapabilities: ["telegram-gateway"],
  requiresCapabilities: ["agent-runtime"],
  documentationReferences: ["https://klyro.dev/providers/telegram"],
});

export const hermesWebui = descriptor({
  id: "hermes-webui",
  kind: "integration",
  displayName: "Hermes WebUI",
  description: "Web interface for Hermes.",
  status: "supported",
  providesCapabilities: ["http-agent-api"],
  requiresCapabilities: ["agent-runtime", "hermes-memory-provider"],
  documentationReferences: ["https://klyro.dev/providers/hermes-webui"],
});

/**
 * Negative-case-only descriptor: requires a capability (`persistent-plugin-directory`)
 * that no catalog provider supplies, so any selection containing it must fail.
 */
export const openclawBridge = descriptor({
  id: "openclaw-bridge",
  kind: "integration",
  displayName: "OpenClaw Bridge",
  description: "Bridge integration with an unsatisfiable requirement.",
  status: "experimental",
  providesCapabilities: [],
  requiresCapabilities: ["persistent-plugin-directory"],
  documentationReferences: ["https://klyro.dev/providers/openclaw-bridge"],
});

/** Every descriptor used by the resolver fixtures. */
export const catalog: Array<ProviderDescriptorType> = [
  hermes,
  mnemosyne,
  telegram,
  hermesWebui,
  openclawBridge,
];

/**
 * Supported fixture: every reference resolves and every capability
 * requirement is satisfied by another selected provider.
 */
export const supportedStack = spec({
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

/** Unsupported fixture: an interface references a provider not in the catalog. */
export const unknownProviderStack = spec({
  apiVersion: "klyro.dev/v1alpha1",
  kind: "AgentStack",
  metadata: { name: "personal-agent" },
  spec: {
    runtime: { provider: "hermes" },
    interfaces: [{ provider: "ghost-ui" }],
    deployment: { renderer: "compose" },
  },
});

/**
 * Unsupported fixture: `openclaw-bridge` requires `persistent-plugin-directory`,
 * which no selected provider supplies.
 */
export const missingCapabilityStack = spec({
  apiVersion: "klyro.dev/v1alpha1",
  kind: "AgentStack",
  metadata: { name: "personal-agent" },
  spec: {
    runtime: { provider: "hermes" },
    interfaces: [{ provider: "openclaw-bridge" }],
    deployment: { renderer: "compose" },
  },
});
