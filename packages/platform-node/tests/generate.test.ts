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
import { FileSystemLayer } from "#node/file-system.ts";
import {
  composeGenerateStages,
  defaultPipeline,
  runComposeGenerationWorkflow,
} from "#app/shell.ts";
import {
  ConfigReadError,
  FileWriteError,
  PlanFailedError,
  RenderFailedError,
  exitCodeFor,
  fileWriteErrorFrom,
} from "#app/errors.ts";
import { FileSystemOpError } from "#filesystem/service.ts";

/**
 * Test-owned mirror of the operational v0.1 catalog (decoded through core
 * schemas). `@klyro/platform-node` deliberately does not depend on
 * `@klyro/catalog` (PRD dependency direction), so this end-to-end seam keeps
 * an explicit mirror and asserts the same single-container native topology.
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
      requiresCapabilities: ["agent-runtime"],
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
        configuration: {
          memory: { memory_enabled: true, user_profile_enabled: true },
          tool_loop_guardrails: { hard_stop_enabled: true },
        },
        services: ["hermes"],
      },
    }),
    binding({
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
      },
    }),
    binding({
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
      },
    }),
    binding({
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
      },
    }),
  ],
};

/**
 * Test-owned mirror of the curated v0.1 Compose deployment profile (the real
 * one ships from `@klyro/catalog` per ADR-0005 IMP-003; this package's tests
 * stay self-contained while exercising the same deployment facts).
 */
const fixtureProfile: ComposeDeploymentProfile = {
  entries: [
    {
      provider: "hermes",
      service: "hermes",
      image: "nousresearch/hermes-agent:v2026.8.18",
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
    },
    {
      provider: "mnemosyne",
      service: "hermes",
      image: "nousresearch/hermes-agent:v2026.8.18",
      commandOverride: [
        "/bin/sh",
        "-lc",
        [
          "set -eu",
          'VENV="/opt/data/venvs/mnemosyne"',
          'if [ ! -x "$$VENV/bin/mnemosyne-hermes" ]; then',
          '  /opt/hermes/.venv/bin/python -m venv "$$VENV"',
          '  "$$VENV/bin/python" -m pip install --disable-pip-version-check "mnemosyne-memory[embeddings]==3.15.1" "mnemosyne-hermes==0.5.0"',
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
      image: "nousresearch/hermes-agent:v2026.8.18",
    },
    {
      provider: "hermes-webui",
      service: "hermes",
      image: "nousresearch/hermes-agent:v2026.8.18",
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
      "config/hermes/config.yaml",
      "klyro.yaml",
    ]);

    // The validated source document is preserved byte-for-byte so comments
    // and operator formatting survive a generation round trip.
    expect(await readFile(nodePath.join(projectDir, "klyro.yaml"), "utf8")).toBe(
      supportedStackYaml,
    );

    // Written bytes equal the pure renderer output exactly (no mutation drift).
    const rendered = renderArtifacts(result.plan);
    if (rendered._tag !== "Success") throw new Error("renderer unexpectedly failed");
    for (const artifact of rendered.success.artifacts) {
      const onDisk = await readFile(nodePath.join(projectDir, artifact.path), "utf8");
      expect(onDisk).toBe(Buffer.from(artifact.content, "base64").toString("utf8"));
    }

    // Compose lands structurally complete: one official runtime service,
    // secrets as names, and native integration ports/configuration.
    const compose = await readFile(nodePath.join(projectDir, "compose.yaml"), "utf8");
    expect(compose).toContain("# klyro-managed-v1:");
    expect(compose).toContain("OPENROUTER_API_KEY: ${OPENROUTER_API_KEY}");
    expect(compose).toContain("nousresearch/hermes-agent:v2026.8.18");
    expect(compose).toContain('API_SERVER_ENABLED: "true"');
    expect(compose).not.toContain("hermes-webui:");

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
        "config/hermes/config.yaml",
        "klyro.yaml",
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
