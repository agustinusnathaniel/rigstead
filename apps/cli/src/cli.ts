/**
 * `klyro` entry point and THE process edge (PRD "Citty and Clack
 * Integration"): Citty routes commands; this module owns exit codes.
 *
 * Exit-code contract (PRD terminal behavior, mapped through
 * `exitCodeFor` for typed failures):
 *
 *   0    success
 *   1    unexpected defect (stack trace only under KLYRO_VERBOSE=1)
 *   2    invalid command or schema input (`KL-CFG-*`, usage errors)
 *   3    unsupported or incompatible stack (`KL-RES-*`)
 *   4    rendering or filesystem failure (`KL-FS-*`, `KL-PLN-*`, `KL-RND-*`)
 *   5    reserved: unavailable external tool / failed external validation
 *        (no v0.1 command performs external validation)
 *   130  user cancellation
 *
 * Commands return their exit code; `process.exitCode` is set here and the
 * process drains naturally — `process.exit` is never called mid-flow.
 */
import { defineCommand, renderUsage, runCommand } from "citty";
import type { CommandDef } from "citty";
import { cliVersion } from "./app/context.ts";
import { UsageError } from "./app/usage.ts";
import { createCommand } from "./commands/create.ts";
import { generateCommand } from "./commands/generate.ts";
import { planCommand } from "./commands/plan.ts";
import { validateCommand } from "./commands/validate.ts";

/**
 * Dispatch table. Citty itself types subcommand registries as
 * `Record<string, CommandDef<any>>` because `CommandDef<T>` is invariant over
 * each command's args shape; this module only forwards raw argv strings to
 * the matched definition, so the widened entry type carries no extra risk.
 */
/* eslint-disable-next-line @typescript-eslint/no-explicit-any */
const COMMANDS: Record<string, CommandDef<any>> = {
  create: createCommand,
  validate: validateCommand,
  plan: planCommand,
  generate: generateCommand,
};

const HELP_FLAGS = new Set(["--help", "-h"]);
const VERSION_FLAGS = new Set(["--version", "-v"]);

const mainCli = defineCommand({
  meta: {
    name: "klyro",
    version: cliVersion(),
    description:
      "Composable stack generator for self-hosted AI agents: validate compatibility and " +
      "generate a reproducible Docker Compose deployment you own.",
  },
  subCommands: COMMANDS,
});

async function bootstrap(): Promise<void> {
  const rawArgs = process.argv.slice(2);
  try {
    // Bare `klyro` renders usage instead of failing (conventional CLI UX).
    if (rawArgs.length === 0) {
      process.stdout.write(`${await renderUsage(mainCli)}\n`);
      return;
    }
    // Builtin help/version flags are handled here rather than through
    // `runMain`, which would call process.exit behind this module's back.
    const [head] = rawArgs;
    if (rawArgs.some((arg) => HELP_FLAGS.has(arg))) {
      const subcommand = head !== undefined ? COMMANDS[head] : undefined;
      process.stdout.write(
        `${subcommand === undefined ? await renderUsage(mainCli) : await renderUsage(subcommand, mainCli)}\n`,
      );
      return;
    }
    if (rawArgs.length === 1 && head !== undefined && VERSION_FLAGS.has(head)) {
      process.stdout.write(`${cliVersion()}\n`);
      return;
    }

    // Commands are dispatched EXPLICITLY because Citty's nested
    // `runCommand(subCommand, ...)` discards the subcommand's return value;
    // this module owns exit-code mapping, so it cannot depend on propagation
    // it does not control.
    const subcommand = head !== undefined ? COMMANDS[head] : undefined;
    if (subcommand === undefined) {
      process.stdout.write(`${await renderUsage(mainCli)}\n`);
      process.stderr.write(
        "klyro: unknown or missing command. Run 'klyro --help' to list commands.\n",
      );
      process.exitCode = 2;
      return;
    }
    const exitCode = await runCommand(subcommand, { rawArgs: rawArgs.slice(1) });
    // Citty wraps handler results as `{ result }`.
    const code = exitCode?.result;
    if (typeof code === "number") {
      process.exitCode = code;
    }
  } catch (error) {
    if (error instanceof UsageError) {
      process.stderr.write(`klyro: ${error.message}\n`);
      process.stderr.write("Run 'klyro <command> --help' for usage.\n");
      process.exitCode = 2;
      return;
    }
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`klyro: unexpected error: ${message}\n`);
    if (process.env.KLYRO_VERBOSE === "1" && error instanceof Error && error.stack !== undefined) {
      // Unexpected defects stay distinguishable in verbose diagnostics
      // (PRD terminal behavior); expected typed failures never print traces.
      process.stderr.write(`${error.stack}\n`);
    }
    process.exitCode = 1;
  }
}

void bootstrap();
