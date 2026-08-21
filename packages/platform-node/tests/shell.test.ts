/**
 * Application shell wiring test (PRD Phase 3): one happy-path specification
 * flows end-to-end through load → validate → resolve against the real curated
 * catalog, and every failure mode surfaces as a typed, exit-code-mappable
 * application error.
 */
import { describe, expect, it } from "vite-plus/test";
import { Effect } from "effect";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as nodePath from "node:path";
import { canonicalJsonStringify } from "@klyro/core/schema/serialize";
import { decodeUnknownResult } from "@klyro/core/schema/parse";
import { Binding as BindingSchema } from "@klyro/core/schema/binding";
import { ProviderDescriptor as ProviderDescriptorSchema } from "@klyro/core/schema/provider";
import type { ProviderId } from "@klyro/core/schema/primitives";
import { FileSystemLayer } from "../src/node/file-system.ts";
import { runValidateWorkflow } from "../src/app/shell.ts";
import {
  ConfigDecodeError,
  ConfigReadError,
  ResolutionConflictError,
  ResolutionFailedError,
  UnsafeOutputPathError,
  YamlParseError,
  OverwriteConflictError,
  FileWriteError,
  exitCodeFor,
} from "../src/app/errors.ts";

/**
 * Local fixtures mirroring the curated v0.1 catalog entries the workflow
 * resolves against. `@klyro/platform-node` deliberately does not depend on
 * `@klyro/catalog` (PRD dependency direction); the shell receives its catalog
 * injected, so tests inject decoded fixture data through the same contract.
 */
const decodeDescriptor = decodeUnknownResult(ProviderDescriptorSchema);
const decodeBinding = decodeUnknownResult(BindingSchema);

function descriptor(input: unknown) {
  const result = decodeDescriptor(input);
  if (result._tag !== "Success") throw new Error(`invalid descriptor fixture`);
  return result.success;
}

function binding(input: unknown) {
  const result = decodeBinding(input);
  if (result._tag !== "Success") throw new Error("invalid binding fixture");
  return result.success;
}

const hermes = descriptor({
  id: "hermes",
  kind: "runtime",
  displayName: "Hermes",
  description: "Self-hostable agent runtime.",
  status: "supported",
  providesCapabilities: ["agent-runtime", "hermes-memory-provider"],
  requiresCapabilities: [],
  documentationReferences: ["https://klyro.dev/providers/hermes"],
});

const mnemosyne = descriptor({
  id: "mnemosyne",
  kind: "service",
  displayName: "Mnemosyne",
  description: "Persistent memory service.",
  status: "supported",
  providesCapabilities: ["persistent-memory"],
  requiresCapabilities: [],
  documentationReferences: ["https://klyro.dev/providers/mnemosyne"],
});

const telegram = descriptor({
  id: "telegram",
  kind: "integration",
  displayName: "Telegram",
  description: "Telegram bot gateway.",
  status: "supported",
  providesCapabilities: ["telegram-gateway"],
  requiresCapabilities: ["agent-runtime"],
  documentationReferences: ["https://klyro.dev/providers/telegram"],
});

const hermesWebui = descriptor({
  id: "hermes-webui",
  kind: "integration",
  displayName: "Hermes WebUI",
  description: "Hermes-compatible web interface.",
  status: "supported",
  providesCapabilities: ["http-agent-api"],
  requiresCapabilities: ["agent-runtime", "hermes-memory-provider"],
  documentationReferences: ["https://klyro.dev/providers/hermes-webui"],
});

const openrouter = descriptor({
  id: "openrouter",
  kind: "service",
  displayName: "OpenRouter",
  description: "External hosted model API.",
  status: "supported",
  providesCapabilities: ["model-access"],
  requiresCapabilities: [],
  documentationReferences: ["https://openrouter.ai/docs"],
});

const mnemosyneNative = binding({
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
    warnings: ["Mnemosyne persists long-term memory on the mnemosyne-data volume."],
  },
});

const telegramGatewayNative = binding({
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
    warnings: ["Keep the bot token in the ignored .env file."],
  },
});

const hermesWebuiNative = binding({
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
    warnings: ["The WebUI has no built-in authentication."],
  },
});

/** Mirror of the curated v0.1 catalog, expressed as injected fixture data. */
const v01Catalog = {
  descriptors: [hermes, mnemosyne, telegram, hermesWebui, openrouter],
  bindings: [mnemosyneNative, telegramGatewayNative, hermesWebuiNative],
};

const supportedStackYaml = `
apiVersion: klyro.dev/v1alpha1
kind: AgentStack

metadata:
  name: personal-agent

spec:
  runtime:
    provider: hermes

  memory:
    provider: mnemosyne

  interfaces:
    - provider: telegram
    - provider: hermes-webui

  model:
    provider: openrouter
    model: anthropic/example-model
    credential:
      environment: OPENROUTER_API_KEY

  deployment:
    renderer: compose
`;

const telegramWithoutRuntimeYaml = `
apiVersion: klyro.dev/v1alpha1
kind: AgentStack
metadata:
  name: broken-agent
spec:
  runtime:
    provider: openrouter
  interfaces:
    - provider: telegram
  deployment:
    renderer: compose
`;

const run = (configPath: string) =>
  Effect.runPromise(Effect.provide(runValidateWorkflow(v01Catalog, configPath), FileSystemLayer));

const writeTempSpec = async (yaml: string): Promise<{ root: string; configPath: string }> => {
  const root = await mkdtemp(nodePath.join(tmpdir(), "klyro-shell-"));
  const configPath = nodePath.join(root, "klyro.yaml");
  await writeFile(configPath, yaml, "utf8");
  return { root, configPath };
};

describe("runValidateWorkflow — happy path through load → validate → resolve", () => {
  it("resolves the flagship v0.1 stack from a YAML file", async () => {
    const { root, configPath } = await writeTempSpec(supportedStackYaml);
    const stack = await run(configPath);

    expect(stack.stackName).toBe("personal-agent");
    expect(stack.selectedProviders).toEqual(["hermes", "mnemosyne", "telegram", "hermes-webui"]);
    expect(stack.chosenBindings.map((binding) => binding.bindingId)).toEqual([
      "mnemosyne-native",
      "telegram-gateway-native",
      "hermes-webui-native",
    ]);
    // Secrets are names only, never values.
    expect(stack.requiredSecrets).toEqual([
      { environment: "OPENROUTER_API_KEY" },
      { environment: "TELEGRAM_BOT_TOKEN" },
    ]);
    // Binding contributions are fully populated by Phase 3 resolution.
    expect(Object.keys(stack.normalizedConfiguration).sort()).toEqual([
      "hermes-webui",
      "mnemosyne",
      "telegram",
    ]);
    expect(stack.warnings.length).toBeGreaterThan(0);
    expect(stack.unresolvedConflicts).toEqual([]);
    await rm(root, { recursive: true, force: true });
  });

  it("is deterministic across repeated runs on identical inputs", async () => {
    const { root, configPath } = await writeTempSpec(supportedStackYaml);
    const first = await run(configPath);
    const second = await run(configPath);
    expect(canonicalJsonStringify(second)).toBe(canonicalJsonStringify(first));
    await rm(root, { recursive: true, force: true });
  });
});

describe("runValidateWorkflow — typed failures", () => {
  it("fails with ConfigReadError for a missing file", async () => {
    const root = await mkdtemp(nodePath.join(tmpdir(), "klyro-shell-"));
    const missing = nodePath.join(root, "absent.yaml");
    const failure = await run(missing).catch((error) => error);
    expect(failure).toBeInstanceOf(ConfigReadError);
    if (failure instanceof ConfigReadError) {
      expect(failure.code).toBe("KL-CFG-001");
      expect(failure.path).toBe(missing);
    }
    await rm(root, { recursive: true, force: true });
  });

  it("fails with YamlParseError for malformed YAML", async () => {
    const { root, configPath } = await writeTempSpec("foo: [unclosed");
    const failure = await run(configPath).catch((error) => error);
    expect(failure).toBeInstanceOf(YamlParseError);
    if (failure instanceof YamlParseError) expect(failure.code).toBe("KL-CFG-002");
    await rm(root, { recursive: true, force: true });
  });

  it("fails with ConfigDecodeError for schema-invalid specifications", async () => {
    const { root, configPath } = await writeTempSpec(`
apiVersion: klyro.dev/v1alpha1
kind: AgentStack
metadata:
  name: personal-agent
spec:
  runtime:
    provider: hermes
  interfaces: []
  deployment:
    renderer: compose
  extraField: true
`);
    const failure = await run(configPath).catch((error) => error);
    expect(failure).toBeInstanceOf(ConfigDecodeError);
    if (failure instanceof ConfigDecodeError) {
      expect(failure.code).toBe("KL-CFG-003");
      expect(failure.message).toContain("extraField");
    }
    await rm(root, { recursive: true, force: true });
  });

  it("fails with KL-RES-002 for an unsupported combination", async () => {
    const { root, configPath } = await writeTempSpec(telegramWithoutRuntimeYaml);
    const failure = await run(configPath).catch((error) => error);
    expect(failure).toBeInstanceOf(ResolutionFailedError);
    if (failure instanceof ResolutionFailedError) {
      expect(failure.code).toBe("KL-RES-002");
      expect(failure.diagnostic._tag).toBe("UnsatisfiedCapability");
    }
    await rm(root, { recursive: true, force: true });
  });

  it("fails with KL-RES-004 when a selected binding cannot attach anywhere", async () => {
    // Synthetic catalog: a runtime that does NOT supply hermes-memory-provider,
    // plus Mnemosyne whose only binding targets that capability.
    const foreignRuntime = descriptor({
      id: "other-runtime",
      kind: "runtime",
      displayName: "Other Runtime",
      description: "",
      status: "experimental",
      providesCapabilities: ["agent-runtime"],
      requiresCapabilities: [],
      documentationReferences: [],
    });
    const danglingMnemosyne = binding({
      id: "mnemosyne-native",
      provider: "mnemosyne",
      kind: "native",
      targetCapability: "hermes-memory-provider",
    });

    const { root, configPath } = await writeTempSpec(`
apiVersion: klyro.dev/v1alpha1
kind: AgentStack
metadata:
  name: dangling-agent
spec:
  runtime:
    provider: other-runtime
  memory:
    provider: mnemosyne
  interfaces: []
  deployment:
    renderer: compose
`);
    const failure = await Effect.runPromise(
      Effect.provide(
        Effect.flip(
          runValidateWorkflow(
            {
              descriptors: [foreignRuntime, mnemosyne],
              bindings: [danglingMnemosyne],
            },
            configPath,
          ),
        ),
        FileSystemLayer,
      ),
    );
    expect(failure).toBeInstanceOf(ResolutionConflictError);
    if (failure instanceof ResolutionConflictError) {
      expect(failure.code).toBe("KL-RES-004");
      expect(failure.conflicts[0].providers).toEqual(["mnemosyne"]);
    }
    await rm(root, { recursive: true, force: true });
  });
});

describe("exit code taxonomy", () => {
  it("maps every typed failure to its stable CLI category", () => {
    const asProviderId = (value: string): ProviderId => value as ProviderId;
    const read = new ConfigReadError({ path: "klyro.yaml", cause: new Error("ENOENT") });
    const parse = new YamlParseError({ path: "klyro.yaml", cause: new Error("bad") });
    const decode = new ConfigDecodeError({ path: "klyro.yaml", issueMessage: "nope" });
    const resolveFailure = new ResolutionFailedError({
      _tag: "UnknownModelProvider",
      code: "KL-RES-003",
      message: "m",
      path: "spec.model.provider",
      providerId: asProviderId("ghost-gpt"),
    });
    const conflict = new ResolutionConflictError([
      { code: "KL-RES-004", message: "m", providers: [asProviderId("mnemosyne")] },
    ]);
    const unsafe = new UnsafeOutputPathError({ path: "../x", message: "escape" });
    const overwrite = new OverwriteConflictError({ conflicts: [{ path: "a.txt", owned: false }] });
    const write = new FileWriteError({ path: "a.txt", cause: new Error("EACCES") });

    expect(exitCodeFor(read)).toBe(2);
    expect(exitCodeFor(parse)).toBe(2);
    expect(exitCodeFor(decode)).toBe(2);
    expect(exitCodeFor(resolveFailure)).toBe(3);
    expect(exitCodeFor(conflict)).toBe(3);
    expect(exitCodeFor(unsafe)).toBe(4);
    expect(exitCodeFor(overwrite)).toBe(4);
    expect(exitCodeFor(write)).toBe(4);
  });
});
