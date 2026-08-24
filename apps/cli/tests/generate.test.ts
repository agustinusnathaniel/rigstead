/**
 * `klyro generate` contract tests (US-02, US-06, US-05): non-interactive
 * generation writes the expected tree; overwrites require an explicit policy;
 * foreign files are preserved by default; reruns are idempotent; and the
 * generated project passes structural Compose validation.
 */
import { afterAll, describe, expect, it } from "vite-plus/test";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import * as nodePath from "node:path";
import { validateGeneratedProject } from "@klyro/renderer-compose/validation/compose-structure";
import type { ProjectFile } from "@klyro/renderer-compose/validation/compose-structure";
import { makeTempDir, runCli, writeFullStackSpec } from "./helpers/run-cli.ts";

const tempRoots: Array<string> = [];
afterAll(async () => {
  for (const dir of tempRoots.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

async function scenario(): Promise<{ root: string; specPath: string }> {
  const root = await makeTempDir("klyro-cli-generate-");
  tempRoots.push(root);
  const specPath = await writeFullStackSpec(root);
  return { root, specPath };
}

const EXPECTED_FILES = [
  "klyro.yaml",
  ".env.example",
  ".gitignore",
  "README.md",
  "compose.yaml",
  nodePath.join("config", "hermes", "config.yaml"),
];

describe("klyro generate — happy path", () => {
  it("accepts the documented --config alias in both forms", async () => {
    const { root, specPath } = await scenario();
    for (const configArg of ["--config", `--config=${specPath}`]) {
      const outDir = nodePath.join(root, configArg === "--config" ? "separated" : "equals");
      const args =
        configArg === "--config"
          ? ["generate", "--config", specPath, "--out", outDir]
          : ["generate", configArg, "--out", outDir];
      const run = await runCli(args);
      expect(run.code).toBe(0);
      expect(run.stdout).toContain("compose.yaml");
    }
  });

  it("writes the expected project tree without a TTY (US-02)", async () => {
    const { root, specPath } = await scenario();
    const outDir = nodePath.join(root, "project");

    const run = await runCli(["generate", specPath, "--out", outDir]);
    expect(run.code).toBe(0);
    expect(run.stderr).toBe("");
    for (const relative of EXPECTED_FILES) {
      const info = await stat(nodePath.join(outDir, relative));
      expect(info.isFile()).toBe(true);
    }
    // Written summary lists every created file.
    for (const relative of EXPECTED_FILES) {
      expect(run.stdout).toContain(`create    ${relative}`);
    }
  });

  it("produces a structurally valid Compose project usable without Klyro (US-05)", async () => {
    const { root, specPath } = await scenario();
    const outDir = nodePath.join(root, "project");
    expect((await runCli(["generate", specPath, "--out", outDir])).code).toBe(0);

    const files: Array<ProjectFile> = [];
    for (const relative of EXPECTED_FILES) {
      files.push({
        path: relative,
        content: await readFile(nodePath.join(outDir, relative), "utf8"),
      });
    }
    const result = validateGeneratedProject(files);
    expect(result._tag).toBe("Success");

    // The generated stack references only env-var NAMES, never values.
    const compose = await readFile(nodePath.join(outDir, "compose.yaml"), "utf8");
    expect(compose).toContain("${OPENROUTER_API_KEY}");
    expect(compose).not.toMatch(/OPENROUTER_API_KEY=.+/);
  });

  it("is byte-identical across repeated generations into separate roots", async () => {
    const { root, specPath } = await scenario();
    const firstDir = nodePath.join(root, "one");
    const secondDir = nodePath.join(root, "two");
    expect((await runCli(["generate", specPath, "--out", firstDir])).code).toBe(0);
    expect((await runCli(["generate", specPath, "--out", secondDir])).code).toBe(0);
    for (const relative of EXPECTED_FILES) {
      const first = await readFile(nodePath.join(firstDir, relative));
      const second = await readFile(nodePath.join(secondDir, relative));
      expect(Buffer.compare(first, second)).toBe(0);
    }
  });

  it("preserves the exact validated source when generating beside klyro.yaml", async () => {
    const { root, specPath } = await scenario();
    const original = `# operator comment\r\n${(await readFile(specPath, "utf8")).replaceAll("\n", "\r\n")}`;
    await writeFile(specPath, original, "utf8");

    const run = await runCli(["generate", specPath, "--out", root]);
    expect(run.code).toBe(0);
    expect(run.stderr).toBe("");
    expect(await readFile(specPath, "utf8")).toBe(original);
    expect(run.stdout).not.toContain("klyro.yaml");
    await expect(stat(nodePath.join(root, "compose.yaml"))).resolves.toBeDefined();
  });

  it("is idempotent: an immediate rerun writes nothing new", async () => {
    const { root, specPath } = await scenario();
    const outDir = nodePath.join(root, "project");
    expect((await runCli(["generate", specPath, "--out", outDir])).code).toBe(0);
    const rerun = await runCli(["generate", specPath, "--out", outDir]);
    expect(rerun.code).toBe(0);
    expect(rerun.stdout).toBe(`generated 0 file(s) into ${outDir}:\n`);
  });

  it("emits machine-readable JSON summaries with --json", async () => {
    const { root, specPath } = await scenario();
    const outDir = nodePath.join(root, "project");
    const run = await runCli(["generate", specPath, "--out", outDir, "--json"]);
    expect(run.code).toBe(0);
    const document = JSON.parse(run.stdout) as {
      outDir: string;
      written: Array<{ path: string; action: string }>;
    };
    expect(document.outDir).toBe(outDir);
    expect(document.written).toHaveLength(EXPECTED_FILES.length);
  });
});

describe("klyro generate — overwrite policy (US-06)", () => {
  it("refuses foreign files on planned paths under the default policy BEFORE writing", async () => {
    const { root, specPath } = await scenario();
    const outDir = nodePath.join(root, "project");
    await mkdir(outDir, { recursive: true });
    await writeFile(nodePath.join(outDir, "README.md"), "# mine\n", "utf8");

    const run = await runCli(["generate", specPath, "--out", outDir]);
    expect(run.code).toBe(4);
    expect(run.stderr).toContain("KL-FS-002");
    expect(run.stderr).toContain("README.md");
    // Nothing else was written either — the refusal precedes the first byte.
    await expect(stat(nodePath.join(outDir, "compose.yaml"))).rejects.toThrow();
  });

  it("emits machine-readable diagnostics for JSON failures", async () => {
    const { root, specPath } = await scenario();
    const outDir = nodePath.join(root, "project");
    await mkdir(outDir, { recursive: true });
    await writeFile(nodePath.join(outDir, "README.md"), "# mine\n", "utf8");

    const run = await runCli(["generate", specPath, "--out", outDir, "--json"]);
    expect(run.code).toBe(4);
    expect(run.stdout).toBe("");
    const document = JSON.parse(run.stderr) as {
      generated: boolean;
      diagnostics: Array<{ code: string; path?: string }>;
    };
    expect(document.generated).toBe(false);
    expect(document.diagnostics[0]).toMatchObject({ code: "KL-FS-002", path: "README.md" });
  });

  it("preserves unexpected user files that Klyro does not plan to write", async () => {
    const { root, specPath } = await scenario();
    const outDir = nodePath.join(root, "project");
    await mkdir(outDir, { recursive: true });
    await writeFile(nodePath.join(outDir, "notes.md"), "user content\n", "utf8");

    const run = await runCli(["generate", specPath, "--out", outDir, "--force"]);
    expect(run.code).toBe(0);
    // notes.md is not a planned artifact: untouched by every policy.
    expect(await readFile(nodePath.join(outDir, "notes.md"), "utf8")).toBe("user content\n");
  });

  it("--overwrite-owned replaces marker-carrying files but refuses foreign content on planned paths", async () => {
    const { root, specPath } = await scenario();
    const outDir = nodePath.join(root, "project");
    expect((await runCli(["generate", specPath, "--out", outDir, "--force"])).code).toBe(0);

    // Managed drift keeps the marker -> replaceable under --overwrite-owned.
    const readmePath = nodePath.join(outDir, "README.md");
    await writeFile(
      readmePath,
      "# klyro-managed-v1: generated by Klyro. Edits may be overwritten by klyro generate.\n\n# drifted\n",
      "utf8",
    );
    const ownedRun = await runCli(["generate", specPath, "--out", outDir, "--overwrite-owned"]);
    expect(ownedRun.code).toBe(0);
    expect(ownedRun.stdout).toContain("overwrite README.md");
    expect(await readFile(readmePath, "utf8")).not.toContain("# drifted");

    // Foreign content WITHOUT the marker on a planned path -> refused.
    await writeFile(readmePath, "# mine\n", "utf8");
    const foreignRun = await runCli(["generate", specPath, "--out", outDir, "--overwrite-owned"]);
    expect(foreignRun.code).toBe(4);
    expect(foreignRun.stderr).toContain("KL-FS-002");
    expect(foreignRun.stderr).toContain(
      "hint: the conflicting file is foreign-owned; re-run with --force",
    );

    // --force replaces anything.
    const forced = await runCli(["generate", specPath, "--out", outDir, "--force"]);
    expect(forced.code).toBe(0);
    expect(await readFile(readmePath, "utf8")).not.toContain("# mine");
  });

  it("regeneration after --force restores canonical bytes (reviewable via VCS)", async () => {
    const { root, specPath } = await scenario();
    const firstDir = nodePath.join(root, "canonical");
    const driftDir = nodePath.join(root, "drifted");
    expect((await runCli(["generate", specPath, "--out", firstDir])).code).toBe(0);
    expect((await runCli(["generate", specPath, "--out", driftDir, "--force"])).code).toBe(0);

    const composePath = nodePath.join(driftDir, "compose.yaml");
    const canonicalCompose = await readFile(nodePath.join(firstDir, "compose.yaml"), "utf8");
    await writeFile(composePath, `${canonicalCompose}# hand edit\n`, "utf8");
    expect((await runCli(["generate", specPath, "--out", driftDir, "--force"])).code).toBe(0);
    expect(await readFile(composePath, "utf8")).toBe(canonicalCompose);
  });
});
