/**
 * `klyro create` contract tests (US-01, Global AC parity):
 *
 * - the flag flow (spawned CLI) and the interactive wizard (driven through
 *   the injectable {@link WizardIo} with scripted answers) produce
 *   BYTE-IDENTICAL `klyro.yaml` files;
 * - a no-TTY run with missing required flags fails fast with usage guidance
 *   and never hangs;
 * - cancellation maps to exit 130 with nothing written;
 * - an existing spec requires explicit confirmation or --yes.
 * - successful creation emits the complete deployment project atomically.
 */
import { afterAll, describe, expect, it } from "vite-plus/test";
import { readFile, rm, stat, writeFile } from "node:fs/promises";
import * as nodePath from "node:path";
import { CANCELLED, type WizardIo } from "#prompts/io.ts";
import { executeCreate } from "#commands/create.ts";
import type { CreateSelections } from "#prompts/selections.ts";
import { makeTempDir, runCli } from "./helpers/run-cli.ts";

const tempRoots: Array<string> = [];
afterAll(async () => {
  for (const dir of tempRoots.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

async function workDir(prefix: string): Promise<string> {
  const dir = await makeTempDir(prefix);
  tempRoots.push(dir);
  return dir;
}

/** The selections every parity scenario shares across both input flows. */
const PARITY_SELECTIONS = {
  name: "parity-agent",
  runtime: "hermes",
  memory: "mnemosyne",
  interfaces: ["telegram", "hermes-webui"],
  model: {
    provider: "openrouter",
    model: "anthropic/example-model",
    credentialEnvironment: "OPENROUTER_API_KEY",
  },
};

interface ScriptedAnswers {
  readonly name?: string | undefined;
  readonly runtime?: string | undefined;
  readonly memory?: string | null | undefined;
  readonly interfaces?: Array<string> | undefined;
  readonly modelProvider?: string | null | undefined;
  readonly model?: string | undefined;
  readonly credentialEnv?: string | undefined;
  readonly confirmOverwrite?: boolean | undefined;
}

/** A deterministic WizardIo answering prompts in fixed order; records calls.
 * Answers left `undefined` behave like cancellation at that prompt. */
function scriptedIo(answers: ScriptedAnswers): { io: WizardIo; prompts: Array<string> } {
  const prompts: Array<string> = [];
  const io: WizardIo = {
    intro: () => {},
    outro: () => {},
    text: async (options) => {
      prompts.push(options.message);
      if (options.message.startsWith("Project name"))
        return answers.name === undefined ? CANCELLED : answers.name;
      if (options.message.startsWith("Model identifier")) return answers.model ?? CANCELLED;
      if (options.message.startsWith("Credential environment")) {
        return answers.credentialEnv ?? CANCELLED;
      }
      throw new Error(`unexpected text prompt: ${options.message}`);
    },
    select: async (options) => {
      prompts.push(options.message);
      if (options.message.startsWith("Agent runtime"))
        return answers.runtime === undefined ? CANCELLED : answers.runtime;
      // `null` is a REAL answer here ("built-in memory"); only undefined cancels.
      if (options.message.startsWith("Memory backend")) {
        return answers.memory === undefined ? CANCELLED : answers.memory;
      }
      if (options.message.startsWith("Model provider")) {
        return answers.modelProvider === undefined ? CANCELLED : answers.modelProvider;
      }
      throw new Error(`unexpected select prompt: ${options.message}`);
    },
    multiselect: async (options) => {
      prompts.push(options.message);
      if (options.message.startsWith("Interfaces")) return answers.interfaces ?? CANCELLED;
      throw new Error(`unexpected multiselect prompt: ${options.message}`);
    },
    confirm: async (options) => {
      prompts.push(options.message);
      return answers.confirmOverwrite === undefined ? CANCELLED : answers.confirmOverwrite;
    },
  };
  return { io, prompts };
}

const captureUi = () => ({
  outLines: [] as Array<string>,
  errLines: [] as Array<string>,
  out(line: string): void {
    this.outLines.push(line);
  },
  err(line: string): void {
    this.errLines.push(line);
  },
});

describe("klyro create — flag flow vs interactive flow parity", () => {
  it("produces byte-identical klyro.yaml from flags and from equivalent wizard answers", async () => {
    // Flow A: full flag parity through the spawned CLI.
    const flagDir = await workDir("klyro-create-flags-");
    const flagRun = await runCli([
      "create",
      flagDir,
      "--name",
      PARITY_SELECTIONS.name,
      "--runtime",
      PARITY_SELECTIONS.runtime,
      "--memory",
      PARITY_SELECTIONS.memory,
      "--interfaces",
      PARITY_SELECTIONS.interfaces.join(","),
      "--model-provider",
      PARITY_SELECTIONS.model.provider,
    ]);
    expect(flagRun.code).toBe(0);

    // Flow B: the same decisions collected interactively (scripted IO).
    const wizardDir = await workDir("klyro-create-wizard-");
    const ui = captureUi();
    const { io } = scriptedIo({
      name: PARITY_SELECTIONS.name,
      runtime: PARITY_SELECTIONS.runtime,
      memory: PARITY_SELECTIONS.memory,
      interfaces: [...PARITY_SELECTIONS.interfaces],
      modelProvider: PARITY_SELECTIONS.model.provider,
      model: PARITY_SELECTIONS.model.model,
      credentialEnv: PARITY_SELECTIONS.model.credentialEnvironment,
    });
    const exitCode = await executeCreate(
      { dir: wizardDir, flags: {}, yes: false, forceInteractive: true },
      ui,
      io,
    );
    expect(exitCode).toBe(0);

    const flagBytes = await readFile(nodePath.join(flagDir, "klyro.yaml"));
    const wizardBytes = await readFile(nodePath.join(wizardDir, "klyro.yaml"));
    expect(Buffer.compare(flagBytes, wizardBytes)).toBe(0);

    // Both flows emit THE canonical document.
    expect(flagBytes.toString("utf8")).toContain("name: parity-agent");
    expect(flagBytes.toString("utf8")).toContain("environment: OPENROUTER_API_KEY");
  });

  it("normalizes explicit model text identically across flags and prompts", async () => {
    const flagDir = await workDir("klyro-create-model-flags-");
    const flagRun = await runCli([
      "create",
      flagDir,
      "--name",
      PARITY_SELECTIONS.name,
      "--runtime",
      PARITY_SELECTIONS.runtime,
      "--model-provider",
      PARITY_SELECTIONS.model.provider,
      "--model",
      ` ${PARITY_SELECTIONS.model.model} `,
      "--credential-env",
      ` ${PARITY_SELECTIONS.model.credentialEnvironment} `,
    ]);
    expect(flagRun.code).toBe(0);

    const wizardDir = await workDir("klyro-create-model-wizard-");
    const ui = captureUi();
    const { io } = scriptedIo({
      name: PARITY_SELECTIONS.name,
      runtime: PARITY_SELECTIONS.runtime,
      memory: null,
      interfaces: [],
      modelProvider: PARITY_SELECTIONS.model.provider,
      model: PARITY_SELECTIONS.model.model,
      credentialEnv: PARITY_SELECTIONS.model.credentialEnvironment,
    });
    expect(
      await executeCreate(
        { dir: wizardDir, flags: {}, yes: false, forceInteractive: true },
        ui,
        io,
      ),
    ).toBe(0);

    expect(
      Buffer.compare(
        await readFile(nodePath.join(flagDir, "klyro.yaml")),
        await readFile(nodePath.join(wizardDir, "klyro.yaml")),
      ),
    ).toBe(0);
  });

  it("writes specs that pass the shared validate command (same decoder)", async () => {
    const dir = await workDir("klyro-create-roundtrip-");
    const created = await runCli([
      "create",
      dir,
      "--name",
      PARITY_SELECTIONS.name,
      "--runtime",
      PARITY_SELECTIONS.runtime,
      "--memory",
      PARITY_SELECTIONS.memory,
      "--interfaces",
      PARITY_SELECTIONS.interfaces.join(","),
      "--model-provider",
      PARITY_SELECTIONS.model.provider,
    ]);
    expect(created.code).toBe(0);
    const validated = await runCli(["validate", nodePath.join(dir, "klyro.yaml")]);
    expect(validated.code).toBe(0);
    expect(validated.stdout).toContain('"parity-agent" is valid');
  });

  it("supports skipping optional sections explicitly (--memory builtin, --model-provider none)", async () => {
    const minimalDir = await workDir("klyro-create-minimal-");
    const run = await runCli([
      "create",
      minimalDir,
      "--name",
      "minimal-agent",
      "--runtime",
      "hermes",
      "--memory",
      "builtin",
      "--model-provider",
      "none",
    ]);
    expect(run.code).toBe(0);
    const yaml = await readFile(nodePath.join(minimalDir, "klyro.yaml"), "utf8");
    expect(yaml).not.toContain("memory:");
    expect(yaml).not.toContain("model:");
    expect(yaml).toContain("provider: hermes");
  });

  it("writes the complete project, and preflights every artifact before mutation", async () => {
    const dir = await workDir("klyro-create-project-");
    const run = await runCli([
      "create",
      dir,
      "--name",
      "complete-agent",
      "--runtime",
      "hermes",
      "--memory",
      "builtin",
      "--model-provider",
      "none",
    ]);
    expect(run.code).toBe(0);
    for (const path of ["klyro.yaml", "compose.yaml", ".env.example", ".gitignore", "README.md"]) {
      await expect(stat(nodePath.join(dir, path))).resolves.toBeDefined();
    }

    const blockedDir = await workDir("klyro-create-preflight-");
    await writeFile(nodePath.join(blockedDir, "compose.yaml"), "# user-owned\n", "utf8");
    const blocked = await runCli([
      "create",
      blockedDir,
      "--name",
      "blocked-agent",
      "--runtime",
      "hermes",
    ]);
    expect(blocked.code).toBe(4);
    expect(blocked.stderr).toContain("KL-FS-002");
    await expect(stat(nodePath.join(blockedDir, "klyro.yaml"))).rejects.toThrow();
  });
});

describe("klyro create — non-TTY behavior (US-02)", () => {
  it("fails fast with usage guidance when required flags are missing; never hangs", async () => {
    const started = Date.now();
    const run = await runCli(["create"], { timeoutMs: 10_000 });
    expect(run.code).toBe(2);
    expect(run.stderr).toContain("--name <name>");
    expect(run.stderr).toContain("--runtime <provider>");
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it("fills defaults for absent OPTIONAL sections without prompting", async () => {
    const dir = await workDir("klyro-create-partial-");
    const run = await runCli(["create", dir, "--name", "partial-agent", "--runtime", "hermes"]);
    expect(run.code).toBe(0);
    const yaml = await readFile(nodePath.join(dir, "klyro.yaml"), "utf8");
    expect(yaml).not.toContain("mnemosyne");
    expect(yaml).not.toContain("model:");
  });
});

describe("klyro create — cancellation and overwrite confirmation", () => {
  it("maps prompt cancellation to exit 130 and writes nothing", async () => {
    const dir = await workDir("klyro-create-cancel-");
    const ui = captureUi();
    const { io } = scriptedIo({}); // first prompt cancelled -> all answers CANCELLED
    const exitCode = await executeCreate(
      { dir, flags: {}, yes: false, forceInteractive: true },
      ui,
      io,
    );
    expect(exitCode).toBe(130);
    expect(ui.errLines).toContain("Cancelled. Nothing was written.");
    await expect(stat(nodePath.join(dir, "klyro.yaml"))).rejects.toThrow();
  });

  it("declining the overwrite confirmation leaves the existing file untouched", async () => {
    const dir = await workDir("klyro-create-decline-");
    const existingPath = nodePath.join(dir, "klyro.yaml");
    await writeFile(existingPath, "apiVersion: keep-me\n", "utf8");

    const ui = captureUi();
    const { io } = scriptedIo({
      name: PARITY_SELECTIONS.name,
      runtime: PARITY_SELECTIONS.runtime,
      memory: PARITY_SELECTIONS.memory,
      interfaces: [...PARITY_SELECTIONS.interfaces],
      modelProvider: null,
      confirmOverwrite: false,
    });
    const exitCode = await executeCreate(
      { dir, flags: {}, yes: false, forceInteractive: true },
      ui,
      io,
    );
    expect(exitCode).toBe(0);
    expect(ui.errLines).toContain('Aborted. "' + existingPath + '" was left untouched.');
    expect(await readFile(existingPath, "utf8")).toBe("apiVersion: keep-me\n");
  });

  it("confirms when a non-spec generated artifact conflicts", async () => {
    const dir = await workDir("klyro-create-artifact-conflict-");
    const composePath = nodePath.join(dir, "compose.yaml");
    await writeFile(composePath, "# user-owned\n", "utf8");

    const ui = captureUi();
    const { io, prompts } = scriptedIo({
      name: PARITY_SELECTIONS.name,
      runtime: PARITY_SELECTIONS.runtime,
      memory: null,
      interfaces: [],
      modelProvider: null,
      confirmOverwrite: true,
    });
    const exitCode = await executeCreate(
      { dir, flags: {}, yes: false, forceInteractive: true },
      ui,
      io,
    );

    expect(exitCode).toBe(0);
    expect(prompts.some((message) => message.includes('"compose.yaml"'))).toBe(true);
    expect(await readFile(composePath, "utf8")).toContain("klyro-managed-v1");
  });

  it("refuses a CONFLICTING spec in non-interactive mode unless --yes is passed", async () => {
    const dir = await workDir("klyro-create-refuse-");
    const specPath = nodePath.join(dir, "klyro.yaml");
    const first = await runCli([
      "create",
      dir,
      "--name",
      PARITY_SELECTIONS.name,
      "--runtime",
      PARITY_SELECTIONS.runtime,
    ]);
    expect(first.code).toBe(0);

    // An identical rerun is an idempotent no-op (skip), not a conflict.
    const rerun = await runCli([
      "create",
      dir,
      "--name",
      PARITY_SELECTIONS.name,
      "--runtime",
      PARITY_SELECTIONS.runtime,
    ]);
    expect(rerun.code).toBe(0);

    // Different selections would OVERWRITE the existing unowned file -> KL-FS-002.
    const refused = await runCli([
      "create",
      dir,
      "--name",
      "renamed-agent",
      "--runtime",
      PARITY_SELECTIONS.runtime,
    ]);
    expect(refused.code).toBe(4);
    expect(refused.stderr).toContain("KL-FS-002");
    expect(refused.stderr).toContain("hint: re-run with --yes");

    // --yes explicitly authorizes the replacement.
    const forced = await runCli([
      "create",
      dir,
      "--name",
      "renamed-agent",
      "--runtime",
      PARITY_SELECTIONS.runtime,
      "--yes",
    ]);
    expect(forced.code).toBe(0);
    expect(await readFile(specPath, "utf8")).toContain("renamed-agent");
  });
});

describe("klyro create — unsupported combinations fail before writes", () => {
  it("reports stable KL-RES diagnostics and writes nothing for an unknown runtime", async () => {
    const dir = await workDir("klyro-create-unsupported-");
    const ui = captureUi();
    const { io } = scriptedIo({
      name: "ghost-agent",
      runtime: "ghost-runtime",
      memory: null,
      interfaces: [],
      modelProvider: null,
    });
    const exitCode = await executeCreate(
      { dir, flags: {}, yes: true, forceInteractive: true },
      ui,
      io,
    );
    expect(exitCode).toBe(3);
    expect(ui.errLines[0]).toMatch(/^KL-RES-001/);
    await expect(stat(nodePath.join(dir, "klyro.yaml"))).rejects.toThrow();
  });

  it("rejects schema-invalid names through the canonical decoder (KL-CFG-003)", async () => {
    const dir = await workDir("klyro-create-badname-");
    const ui = captureUi();
    const { io } = scriptedIo({
      name: "Invalid Name!",
      runtime: PARITY_SELECTIONS.runtime,
      memory: null,
      interfaces: [],
      modelProvider: null,
    });
    const exitCode = await executeCreate(
      { dir, flags: {}, yes: true, forceInteractive: true },
      ui,
      io,
    );
    expect(exitCode).toBe(2);
    expect(ui.errLines[0]).toMatch(/^KL-CFG-003/);
    await expect(stat(nodePath.join(dir, "klyro.yaml"))).rejects.toThrow();
  });
});

// Type-level guard: the wizard contract keeps returning plain data.
export type { CreateSelections };
