/**
 * Spawn helper for the CLI integration suite: every test executes the REAL
 * entry point (`src/main.ts`) with Node's native TypeScript stripping — the
 * exact bytes the `klyro` bin ships (see `bin/klyro.js`). No build step, no
 * transpiled variant that could drift from source.
 *
 * Environment hardening for determinism: NO_COLOR is forced so no presenter
 * or dependency can inject ANSI styling into captured streams.
 */
import { spawn } from "node:child_process";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as nodePath from "node:path";

export const CLI_ENTRY = nodePath.resolve(import.meta.dirname, "../../src/main.ts");

export interface CliRun {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface RunCliOptions {
  readonly cwd?: string | undefined;
  /** Extra environment variables layered over a NO_COLOR-hardened base. */
  readonly env?: Record<string, string> | undefined;
  readonly timeoutMs?: number | undefined;
}

export async function runCli(args: Array<string>, options: RunCliOptions = {}): Promise<CliRun> {
  const child = spawn(process.execPath, [CLI_ENTRY, ...args], {
    cwd: options.cwd,
    env: { ...process.env, NO_COLOR: "1", CI: "1", ...options.env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  return await new Promise<CliRun>((resolvePromise, rejectPromise) => {
    let stdout = "";
    let stderr = "";
    const timer =
      options.timeoutMs === undefined
        ? undefined
        : setTimeout(() => {
            child.kill("SIGKILL");
            rejectPromise(
              new Error(`klyro ${args.join(" ")} timed out after ${options.timeoutMs}ms`),
            );
          }, options.timeoutMs);
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.on("error", (error) => {
      if (timer !== undefined) clearTimeout(timer);
      rejectPromise(error);
    });
    child.on("close", (code) => {
      if (timer !== undefined) clearTimeout(timer);
      resolvePromise({ code: code ?? -1, stdout, stderr });
    });
  });
}

/** A temp directory to work in; cleaned up by the caller via `rm -r`. */
export async function makeTempDir(prefix: string): Promise<string> {
  return mkdtemp(nodePath.join(tmpdir(), prefix));
}

/** The full-stack reference specification used across suites. */
export async function writeFullStackSpec(directory: string): Promise<string> {
  const specPath = nodePath.join(directory, "klyro.yaml");
  await writeFile(
    specPath,
    [
      "apiVersion: klyro.dev/v1alpha1",
      "kind: AgentStack",
      "",
      "metadata:",
      "  name: personal-agent",
      "",
      "spec:",
      "  runtime:",
      "    provider: hermes",
      "",
      "  memory:",
      "    provider: mnemosyne",
      "",
      "  interfaces:",
      "    - provider: telegram",
      "    - provider: hermes-webui",
      "",
      "  model:",
      "    provider: openrouter",
      "    model: anthropic/example-model",
      "    credential:",
      "      environment: OPENROUTER_API_KEY",
      "",
      "  deployment:",
      "    renderer: compose",
      "",
    ].join("\n"),
    "utf8",
  );
  return specPath;
}
