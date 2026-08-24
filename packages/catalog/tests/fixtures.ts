/**
 * Version-controlled compatibility fixtures for the curated v0.1 catalog
 * (PRD "Evaluation Strategy"): supported specifications resolved against the
 * real catalog, and unsupported combinations with expected stable diagnostics.
 *
 * Fixtures are plain data decoded through the canonical `@klyro/core`
 * schemas, so tests exercise exactly what production resolution receives.
 */
import { decodeUnknownResult } from "@klyro/core/schema/parse";
import { StackSpec, type StackSpec as StackSpecType } from "@klyro/core/schema/stack-spec";

const decodeSpec = decodeUnknownResult(StackSpec);

function spec(input: unknown): StackSpecType {
  const result = decodeSpec(input);
  if (result._tag !== "Success") {
    throw new Error(`invalid stack fixture: ${JSON.stringify(input)}`);
  }
  return result.success;
}

/**
 * Supported fixture: the full v0.1 stack — Hermes runtime, Mnemosyne memory,
 * both interfaces, and OpenRouter model configuration.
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

/**
 * Supported fixture: Hermes built-in memory (no explicit memory selection).
 */
export const builtinMemoryStack = spec({
  apiVersion: "klyro.dev/v1alpha1",
  kind: "AgentStack",
  metadata: { name: "builtin-memory-agent" },
  spec: {
    runtime: { provider: "hermes" },
    interfaces: [],
    deployment: { renderer: "compose" },
  },
});

/** Unsupported fixture: OpenRouter is a model service, not a memory binding. */
export const unboundMemoryStack = spec({
  apiVersion: "klyro.dev/v1alpha1",
  kind: "AgentStack",
  metadata: { name: "unbound-memory-agent" },
  spec: {
    runtime: { provider: "hermes" },
    memory: { provider: "openrouter" },
    interfaces: [],
    deployment: { renderer: "compose" },
  },
});

/**
 * Unsupported fixture: OpenRouter — a configuration-only model provider — is
 * selected as the runtime, so the Telegram gateway's `agent-runtime`
 * requirement is unsatisfiable. Must fail with the stable KL-RES-002
 * diagnostic instead of resolving partially.
 */
export const telegramWithoutRuntimeStack = spec({
  apiVersion: "klyro.dev/v1alpha1",
  kind: "AgentStack",
  metadata: { name: "broken-agent" },
  spec: {
    runtime: { provider: "openrouter" },
    interfaces: [{ provider: "telegram" }],
    deployment: { renderer: "compose" },
  },
});
