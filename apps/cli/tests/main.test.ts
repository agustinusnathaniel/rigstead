/**
 * CLI surface tests: command routing, help, version, and the usage-error
 * exit code. Output must be free of ANSI styling in non-TTY runs.
 */
import { afterAll, describe, expect, it } from "vite-plus/test";
import { rm } from "node:fs/promises";
import { makeTempDir, runCli, writeFullStackSpec } from "./helpers/run-cli.ts";

const tempRoots: Array<string> = [];
afterAll(async () => {
  for (const dir of tempRoots.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

const NO_ANSI = /\[[0-9;]*m/;

describe("klyro — routing and help", () => {
  it("renders usage for a bare invocation with exit code 0", async () => {
    const run = await runCli([]);
    expect(run.code).toBe(0);
    expect(run.stdout).toContain("USAGE");
    expect(run.stdout).toMatch(/create.*validate.*plan.*generate/s);
  });

  it("lists all four required commands via --help", async () => {
    const run = await runCli(["--help"]);
    expect(run.code).toBe(0);
    for (const command of ["create", "validate", "plan", "generate"]) {
      expect(run.stdout).toContain(command);
    }
  });

  it("shows per-command help including flag documentation", async () => {
    const run = await runCli(["create", "--help"]);
    expect(run.code).toBe(0);
    for (const flag of [
      "--runtime",
      "--memory",
      "--interfaces",
      "--model-provider",
      "--name",
      "--yes",
    ]) {
      expect(run.stdout).toContain(flag);
    }
    expect(run.stdout).toContain("Confirm replacement of conflicting generated files");
    expect(run.stdout).toContain("does not supply missing selections");
    expect(run.stdout).not.toContain("Accept defaults");
  });

  it("documents the --config alias", async () => {
    const run = await runCli(["validate", "--help"]);
    expect(run.code).toBe(0);
    expect(run.stdout).toContain("--config");
  });

  it("prints the package version with --version", async () => {
    const run = await runCli(["--version"]);
    expect(run.code).toBe(0);
    expect(run.stdout.trim()).toMatch(/^\d+\.\d+\.\d+/);
  });

  it("exits 2 for an unknown command", async () => {
    const run = await runCli(["frobnicate"]);
    expect(run.code).toBe(2);
    expect(run.stderr).toContain("unknown or missing command");
  });

  it("exits 2 with guidance when a required positional is missing", async () => {
    const dir = await makeTempDir("klyro-cli-usage-");
    tempRoots.push(dir);
    const run = await runCli(["validate"], { cwd: dir });
    expect(run.code).toBe(2);
    expect(run.stderr).toContain("Missing required argument");
  });

  it("rejects unknown options and extra positional arguments", async () => {
    const dir = await makeTempDir("klyro-cli-strict-args-");
    tempRoots.push(dir);
    const specPath = await writeFullStackSpec(dir);

    const unknown = await runCli(["validate", "--bogus", specPath]);
    expect(unknown.code).toBe(2);
    expect(unknown.stderr).toContain("Unknown option");

    const extra = await runCli(["validate", specPath, "another.yaml"]);
    expect(extra.code).toBe(2);
    expect(extra.stderr).toContain("Unexpected extra positional argument");
  });

  it("accepts --config in either spelling and rejects conflicting paths", async () => {
    const dir = await makeTempDir("klyro-cli-config-alias-");
    tempRoots.push(dir);
    const specPath = await writeFullStackSpec(dir);

    for (const args of [
      ["validate", "--config", specPath],
      ["validate", `--config=${specPath}`],
      ["validate", specPath, "--config", specPath],
    ]) {
      const run = await runCli(args);
      expect(run.code).toBe(0);
      expect(run.stdout).toContain('"personal-agent" is valid');
    }

    const conflict = await runCli(["validate", specPath, "--config", `${specPath}.other`]);
    expect(conflict.code).toBe(2);
    expect(conflict.stderr).toContain("--config disagree");
  });
});

describe("klyro — terminal behavior", () => {
  it("keeps stdout free of ANSI escape codes when piped (even without NO_COLOR)", async () => {
    const run = await runCli(["--help"], { env: { NO_COLOR: "" } });
    expect(run.code).toBe(0);
    expect(NO_ANSI.test(run.stdout)).toBe(false);
  });
});
