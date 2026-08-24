/**
 * `klyro plan` contract tests (AD-021, US-04): the manifest reports
 * create/overwrite/skip actions with unified diffs against on-disk state,
 * performs NO writes of any kind, and is byte-stable across repeated runs.
 */
import { afterAll, describe, expect, it } from "vite-plus/test";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import * as nodePath from "node:path";
import { makeTempDir, runCli, writeFullStackSpec } from "./helpers/run-cli.ts";

const tempRoots: Array<string> = [];
afterAll(async () => {
  for (const dir of tempRoots.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

async function scenario(): Promise<{ root: string; specPath: string }> {
  const root = await makeTempDir("klyro-cli-plan-");
  tempRoots.push(root);
  const specPath = await writeFullStackSpec(root);
  return { root, specPath };
}

/** Recursive byte map of a directory tree (relative POSIX path -> bytes). */
async function snapshot(directory: string): Promise<Map<string, Buffer>> {
  const files = new Map<string, Buffer>();
  const walk = async (current: string): Promise<void> => {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const absolute = nodePath.join(current, entry.name);
      if (entry.isDirectory()) {
        await walk(absolute);
      } else {
        files.set(nodePath.relative(directory, absolute), await readFile(absolute));
      }
    }
  };
  try {
    await walk(directory);
  } catch {
    // Directory may not exist yet; an empty tree is a valid snapshot.
  }
  return files;
}

describe("klyro plan — fresh directory", () => {
  it("reports every artifact as create with empty diffs and writes NOTHING", async () => {
    const { root, specPath } = await scenario();
    const outDir = nodePath.join(root, "project");
    const before = await snapshot(outDir);

    const run = await runCli(["plan", specPath, "--out", outDir]);
    expect(run.code).toBe(0);
    expect(run.stderr).toBe("");

    expect(run.stdout).toContain("artifacts (6):");
    expect(run.stdout).toContain("create    klyro.yaml");
    expect(run.stdout).toContain("create    compose.yaml");
    expect(run.stdout).toContain("create    .env.example");
    expect(run.stdout).toContain("create    README.md");
    expect(run.stdout).toContain("create    .gitignore");
    expect(run.stdout).toContain("create    config/hermes/config.yaml");
    // No diffs section when everything would be created fresh.
    expect(run.stdout).not.toContain("diffs against");

    // AD-021: plan NEVER writes.
    expect(await snapshot(outDir)).toEqual(before);

    // Topology summary (US-04): services, secret NAMES, ports visible.
    expect(run.stdout).toContain("services (1): hermes");
    expect(run.stdout).toContain("OPENROUTER_API_KEY (secret)");
    expect(run.stdout).toContain("hermes:9119:9119/tcp");

    // US-04: the plan identifies each chosen runtime-specific binding.
    expect(run.stdout).toContain("bindings (3):");
    expect(run.stdout).toContain("  mnemosyne-native -> hermes-memory-provider (mnemosyne)");
    expect(run.stdout).toContain("  telegram-gateway-native -> agent-runtime (telegram)");
    expect(run.stdout).toContain("  hermes-webui-native -> agent-runtime (hermes-webui)");
  });

  it("is byte-stable across repeated runs on identical inputs + disk state", async () => {
    const { root, specPath } = await scenario();
    const outDir = nodePath.join(root, "project");
    const first = await runCli(["plan", specPath, "--out", outDir]);
    const second = await runCli(["plan", specPath, "--out", outDir]);
    expect(second.code).toBe(first.code);
    // Byte-level comparison of full stdout.
    expect(
      Buffer.compare(Buffer.from(second.stdout, "utf8"), Buffer.from(first.stdout, "utf8")),
    ).toBe(0);
  });
});

describe("klyro plan — existing project states", () => {
  it("accepts the documented --config alias in both forms", async () => {
    const { root, specPath } = await scenario();
    for (const configArg of ["--config", `--config=${specPath}`]) {
      const outDir = nodePath.join(root, configArg === "--config" ? "separated" : "equals");
      const args =
        configArg === "--config"
          ? ["plan", "--config", specPath, "--out", outDir]
          : ["plan", configArg, "--out", outDir];
      const run = await runCli(args);
      expect(run.code).toBe(0);
      expect(run.stdout).toContain("artifacts (6):");
    }
  });

  it("identifies chosen runtime-specific bindings in --json mode (US-04)", async () => {
    const { root, specPath } = await scenario();
    const outDir = nodePath.join(root, "project");

    const run = await runCli(["plan", specPath, "--out", outDir, "--json"]);
    expect(run.code).toBe(0);
    const document = JSON.parse(run.stdout) as {
      bindings: Array<{ integration: string; bindingId: string; targetCapability: string }>;
    };
    // Records carry the ChosenBinding schema field names, in the resolver's
    // canonical order.
    expect(document.bindings).toEqual([
      {
        integration: "mnemosyne",
        bindingId: "mnemosyne-native",
        targetCapability: "hermes-memory-provider",
      },
      {
        integration: "telegram",
        bindingId: "telegram-gateway-native",
        targetCapability: "agent-runtime",
      },
      {
        integration: "hermes-webui",
        bindingId: "hermes-webui-native",
        targetCapability: "agent-runtime",
      },
    ]);
  });

  it("shows overwrite with diff body for modified owned files and skip for unchanged ones", async () => {
    const { root, specPath } = await scenario();
    const outDir = nodePath.join(root, "project");

    // Seed the project by generating it once.
    const generateRun = await runCli(["generate", specPath, "--out", outDir, "--force"]);
    expect(generateRun.code).toBe(0);

    // Hand-edit one managed file.
    const readmePath = nodePath.join(outDir, "README.md");
    const originalReadme = await readFile(readmePath, "utf8");
    await writeFile(readmePath, `${originalReadme}Manual drift line.\n`, "utf8");

    const run = await runCli(["plan", specPath, "--out", outDir]);
    expect(run.code).toBe(0);
    expect(run.stdout).toContain("overwrite README.md");
    expect(run.stdout).toContain("skip      compose.yaml");
    // Planning shows the drift being REMOVED: intended (canonical) content
    // vs current on-disk state.
    expect(run.stdout).toContain("-Manual drift line.");

    // And still no writes happened during planning.
    expect(await readFile(readmePath, "utf8")).toBe(`${originalReadme}Manual drift line.\n`);
  });

  it("flags unowned destinations so review can catch them before generating", async () => {
    const { root, specPath } = await scenario();
    const outDir = nodePath.join(root, "project");
    await mkdir(outDir, { recursive: true });
    await writeFile(nodePath.join(outDir, "README.md"), "# mine\n", "utf8");

    const run = await runCli(["plan", specPath, "--out", outDir, "--json"]);
    expect(run.code).toBe(0);
    const document = JSON.parse(run.stdout) as {
      artifacts: Array<{ path: string; action: string; owned: boolean; diff: string }>;
    };
    const readme = document.artifacts.find((artifact) => artifact.path === "README.md");
    expect(readme?.action).toBe("overwrite");
    expect(readme?.owned).toBe(false);
    // Generated READMEs carry the managed marker in Markdown-comment form.
    expect(readme?.diff).toContain("-# mine\n+<!-- klyro-managed-v1:");

    const human = await runCli(["plan", specPath, "--out", outDir]);
    expect(human.code).toBe(0);
    expect(human.stdout).toContain("overwrite README.md [foreign; --force]");
  });

  it("redacts secret values from planned diffs", async () => {
    const { root, specPath } = await scenario();
    const outDir = nodePath.join(root, "project");
    expect((await runCli(["generate", specPath, "--out", outDir, "--force"])).code).toBe(0);

    const composePath = nodePath.join(outDir, "compose.yaml");
    const compose = await readFile(composePath, "utf8");
    await writeFile(
      composePath,
      compose.replace(
        "OPENROUTER_API_KEY: ${OPENROUTER_API_KEY}",
        "OPENROUTER_API_KEY: live-secret",
      ),
      "utf8",
    );

    const run = await runCli(["plan", specPath, "--out", outDir]);
    expect(run.code).toBe(0);
    expect(run.stdout).not.toContain("live-secret");
    expect(run.stdout).toContain("OPENROUTER_API_KEY: [REDACTED]");
  });
});
