/**
 * Generation pipeline integration tests (PRD Phase 4): the full six-stage
 * workflow load → validate → resolve → plan → render → write runs against the
 * real Node filesystem layer, rendering always completes before writes begin,
 * and raw filesystem op failures are normalized to typed app errors at the
 * stage seam so exit-code mapping stays total.
 */
import { describe, expect, it } from "vite-plus/test";
import { Effect } from "effect";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as nodePath from "node:path";
import { decodeUnknownResult } from "@klyro/core/schema/parse";
import { Binding as BindingSchema } from "@klyro/core/schema/binding";
import { ProviderDescriptor as ProviderDescriptorSchema } from "@klyro/core/schema/provider";
import type { ComposeDeploymentProfile } from "@klyro/renderer-compose/model/profile";
import { renderArtifacts } from "@klyro/renderer-compose/render/render-artifacts";
import { FileSystemLayer } from "../src/node/file-system.ts";
import {
  composeGenerateStages,
  defaultPipeline,
  runComposeGenerationWorkflow,
} from "../src/app/shell.ts";
import {
  ConfigReadError,
  FileWriteError,
  PlanFailedError,
  RenderFailedError,
  exitCodeFor,
  fileWriteErrorFrom,
} from "../src/app/errors.ts";
import { FileSystemOpError } from "../src/filesystem/service.ts";

/**
 * Fixture catalog mirroring the curated v0.1 entries (decoded through core
 * schemas), including deployment-relevant contributions such as mounts and
 * environment requirements. `@klyro/platform-node` deliberately does not
 * depend on `@klyro/catalog` (PRD dependency direction).
 */
const decodeDescriptor = decodeUnknownResult(ProviderDescriptorSchema);
const decodeBinding = decodeUnknownResult(BindingSchema);

function descriptor(input: unknown) {
  const result = decodeDescriptor(input);
  if (result._tag !== "Success") throw new Error("invalid descriptor fixture");
  return result.success;
}

function binding(input: unknown) {
  const result = decodeBinding(input);
  if (result._tag !== "Success") throw new Error("invalid binding fixture");
  return result.success;
}

const v01Catalog = {
  descriptors: [
    descriptor({
      id: "hermes",
      kind: "runtime",
      displayName: "Hermes",
      description: "Self-hostable agent runtime.",
      status: "supported",
      providesCapabilities: ["agent-runtime", "hermes-memory-provider"],
      requiresCapabilities: [],
      documentationReferences: ["https://klyro.dev/providers/hermes"],
    }),
    descriptor({
      id: "mnemosyne",
      kind: "service",
      displayName: "Mnemosyne",
      description: "Persistent memory service.",
      status: "supported",
      providesCapabilities: ["persistent-memory"],
      requiresCapabilities: [],
      documentationReferences: ["https://klyro.dev/providers/mnemosyne"],
    }),
    descriptor({
      id: "telegram",
      kind: "integration",
      displayName: "Telegram",
      description: "Telegram bot gateway.",
      status: "supported",
      providesCapabilities: ["telegram-gateway"],
      requiresCapabilities: ["agent-runtime"],
      documentationReferences: ["https://klyro.dev/providers/telegram"],
    }),
    descriptor({
      id: "hermes-webui",
      kind: "integration",
      displayName: "Hermes WebUI",
      description: "Hermes-compatible web interface.",
      status: "supported",
      providesCapabilities: ["http-agent-api"],
      requiresCapabilities: ["agent-runtime", "hermes-memory-provider"],
      documentationReferences: ["https://klyro.dev/providers/hermes-webui"],
    }),
    descriptor({
      id: "openrouter",
      kind: "service",
      displayName: "OpenRouter",
      description: "External hosted model API used as Hermes' model provider.",
      status: "supported",
      providesCapabilities: ["model-access"],
      requiresCapabilities: [],
      documentationReferences: ["https://openrouter.ai/docs"],
    }),
  ],
  bindings: [
    binding({
      id: "hermes-builtin-memory",
      provider: "hermes",
      kind: "native",
      targetCapability: "hermes-memory-provider",
      contributes: {
        configuration: { memoryBackend: "builtin", storagePath: "/data/memory" },
        services: ["hermes"],
        mounts: [{ source: "hermes-data", target: "/data" }],
      },
    }),
    binding({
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
    }),
    binding({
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
    }),
    binding({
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
    }),
  ],
};

/**
 * Test-owned mirror of the curated v0.1 Compose deployment profile (the real
 * one ships from `@klyro/catalog` per ADR-0005 IMP-003; this package's tests
 * stay self-contained, mirroring curated data exactly like the catalog above).
 */
const fixtureProfile: ComposeDeploymentProfile = {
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

const writeTempSpec = async (yaml: string): Promise<{ root: string; configPath: string }> => {
  const root = await mkdtemp(nodePath.join(tmpdir(), "klyro-generate-spec-"));
  const configPath = nodePath.join(root, "klyro.yaml");
  await writeFile(configPath, yaml, "utf8");
  return { root, configPath };
};

const freshProjectDir = async (): Promise<string> => {
  const parent = await mkdtemp(nodePath.join(tmpdir(), "klyro-generate-out-"));
  const projectDir = nodePath.join(parent, "project");
  await mkdir(projectDir);
  return projectDir;
};

describe("runComposeGenerationWorkflow — six-stage happy path", () => {
  it("writes the complete generated project through plan → render → write", async () => {
    const { root, configPath } = await writeTempSpec(supportedStackYaml);
    const projectDir = await freshProjectDir();

    const result = await Effect.runPromise(
      Effect.provide(
        runComposeGenerationWorkflow(v01Catalog, fixtureProfile, configPath, projectDir),
        FileSystemLayer,
      ),
    );

    expect(result.written.map((artifact) => artifact.path).sort()).toEqual([
      ".env.example",
      ".gitignore",
      "README.md",
      "compose.yaml",
      "config/integrations/hermes-webui/config.yaml",
    ]);

    // Written bytes equal the pure renderer output exactly (no mutation drift).
    const rendered = renderArtifacts(result.plan);
    if (rendered._tag !== "Success") throw new Error("renderer unexpectedly failed");
    for (const artifact of rendered.success.artifacts) {
      const onDisk = await readFile(nodePath.join(projectDir, artifact.path), "utf8");
      expect(onDisk).toBe(Buffer.from(artifact.content, "base64").toString("utf8"));
    }

    // Compose lands structurally complete: runtime first, secrets as names.
    const compose = await readFile(nodePath.join(projectDir, "compose.yaml"), "utf8");
    expect(compose).toContain("# klyro-managed-v1:");
    expect(compose).toContain("OPENROUTER_API_KEY: ${OPENROUTER_API_KEY}");
    expect(compose.indexOf("services:") < compose.indexOf("hermes-webui:")).toBe(true);

    await rm(root, { recursive: true, force: true });
    await rm(projectDir, { recursive: true, force: true });
  });

  it("is byte-identical across repeated generations into separate roots", async () => {
    const { root, configPath } = await writeTempSpec(supportedStackYaml);
    const firstDir = await freshProjectDir();
    const secondDir = await freshProjectDir();
    const run = (projectDir: string) =>
      Effect.runPromise(
        Effect.provide(
          runComposeGenerationWorkflow(v01Catalog, fixtureProfile, configPath, projectDir),
          FileSystemLayer,
        ),
      );
    await run(firstDir);
    await run(secondDir);

    const readAll = async (dir: string): Promise<string> => {
      const paths = [
        "compose.yaml",
        ".env.example",
        ".gitignore",
        "README.md",
        "config/integrations/hermes-webui/config.yaml",
      ];
      return JSON.stringify(
        await Promise.all(paths.map((path) => readFile(nodePath.join(dir, path), "utf8"))),
      );
    };
    expect(await readAll(secondDir)).toBe(await readAll(firstDir));

    await rm(root, { recursive: true, force: true });
    await rm(firstDir, { recursive: true, force: true });
    await rm(secondDir, { recursive: true, force: true });
  });
});

describe("generation failure seams", () => {
  it("normalizes raw FileSystemOpError into typed FileWriteError (exit-code totality)", async () => {
    const { root, configPath } = await writeTempSpec(supportedStackYaml);
    // A FILE where the project root should be: stat-ing `<root>/compose.yaml`
    // raises ENOTDIR inside the writer's inspection step -> raw
    // FileSystemOpError, which must be normalized before exiting the workflow.
    const parent = await mkdtemp(nodePath.join(tmpdir(), "klyro-generate-blocked-"));
    const blockedRoot = nodePath.join(parent, "project");
    await writeFile(blockedRoot, "not a directory", "utf8");

    const failure = await Effect.runPromise(
      Effect.flip(
        Effect.provide(
          runComposeGenerationWorkflow(v01Catalog, fixtureProfile, configPath, blockedRoot),
          FileSystemLayer,
        ),
      ),
    ).catch((error) => error);

    expect(failure).toBeInstanceOf(FileWriteError);
    expect(failure).not.toBeInstanceOf(FileSystemOpError);
    if (failure instanceof FileWriteError) {
      expect(failure.code).toBe("KL-FS-003");
      expect(exitCodeFor(failure)).toBe(4);
    }

    await rm(root, { recursive: true, force: true });
    await rm(parent, { recursive: true, force: true });
  });

  it("refuses to overwrite foreign files under the default policy before writing", async () => {
    const { root, configPath } = await writeTempSpec(supportedStackYaml);
    const projectDir = await freshProjectDir();
    // A user-owned README without the managed marker must block the run.
    await writeFile(nodePath.join(projectDir, "README.md"), "# mine\n", "utf8");

    const failure = await Effect.runPromise(
      Effect.flip(
        Effect.provide(
          runComposeGenerationWorkflow(v01Catalog, fixtureProfile, configPath, projectDir),
          FileSystemLayer,
        ),
      ),
    ).catch((error) => error);

    // Default overwrite policy is "refuse": conflict detected before any write.
    expect(failure._tag).toBe("OverwriteConflictError");
    expect(exitCodeFor(failure)).toBe(4);

    await rm(root, { recursive: true, force: true });
    await rm(projectDir, { recursive: true, force: true });
  });
});

describe("app error seam helpers", () => {
  it("maps plan/render failures into exit-code category 4", () => {
    expect(
      exitCodeFor(
        new PlanFailedError({
          _tag: "PlanError",
          code: "KL-PLN-002",
          subject: "ghost",
          message: "no profile entry",
        }),
      ),
    ).toBe(4);
    expect(
      exitCodeFor(
        new RenderFailedError({
          _tag: "RenderError",
          code: "KL-RND-001",
          subject: "compose.yaml",
          message: "duplicate path",
        }),
      ),
    ).toBe(4);
  });

  it("fileWriteErrorFrom preserves path/cause and annotates the operation", () => {
    const cause = new Error("ENOTDIR");
    const normalized = fileWriteErrorFrom(
      new FileSystemOpError({
        op: "ensure-directory",
        path: "/tmp/project/config",
        cause,
      }),
    );
    expect(normalized.code).toBe("KL-FS-003");
    expect(normalized.path).toBe("/tmp/project/config");
    expect(normalized.cause).toBe(cause);
    expect(normalized.message).toContain("ensure-directory");
  });
});

describe("pipeline composition", () => {
  it("omits generation stages unless a deployment profile is configured", () => {
    const validateOnly = defaultPipeline(v01Catalog);
    expect(validateOnly.generate).toBeUndefined();

    const generating = defaultPipeline(v01Catalog, { profile: fixtureProfile });
    expect(generating.generate).toBeDefined();
    // The standalone stage builder exposes the same contract.
    expect(Object.keys(composeGenerateStages(fixtureProfile)).sort()).toEqual([
      "plan",
      "render",
      "write",
    ]);
  });

  it("keeps ConfigReadError normalization for missing specs (validate-only path)", async () => {
    const missing = nodePath.join(tmpdir(), "klyro-absent-klyro.yaml");
    const failure = await Effect.runPromise(
      Effect.flip(Effect.provide(defaultPipeline(v01Catalog).loadSpec(missing), FileSystemLayer)),
    ).catch((error) => error);
    expect(failure).toBeInstanceOf(ConfigReadError);
    if (failure instanceof ConfigReadError) expect(exitCodeFor(failure)).toBe(2);
  });
});
