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
import { cliVersion } from "#app/context.ts";
import { nodeUi } from "#app/ui.ts";
import { UsageError } from "#app/usage.ts";
import { createCommand } from "#commands/create.ts";
import { generateCommand } from "#commands/generate.ts";
import { planCommand } from "#commands/plan.ts";
import { validateCommand } from "#commands/validate.ts";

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

type OptionKind = "boolean" | "value";

/** The strict argv surface owned by each subcommand. */
const COMMAND_OPTIONS: Record<string, Record<string, OptionKind>> = {
  create: {
    runtime: "value",
    memory: "value",
    interfaces: "value",
    "model-provider": "value",
    model: "value",
    "credential-env": "value",
    name: "value",
    yes: "boolean",
  },
  validate: { config: "value", json: "boolean" },
  plan: { config: "value", out: "value", json: "boolean" },
  generate: {
    config: "value",
    out: "value",
    "overwrite-owned": "boolean",
    force: "boolean",
    json: "boolean",
  },
};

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
      nodeUi.out(await renderUsage(mainCli));
      return;
    }
    // Builtin help/version flags are handled here rather than through
    // `runMain`, which would call process.exit behind this module's back.
    const [head] = rawArgs;
    if (rawArgs.some((arg) => HELP_FLAGS.has(arg))) {
      const subcommand = head !== undefined ? COMMANDS[head] : undefined;
      nodeUi.out(
        subcommand === undefined
          ? await renderUsage(mainCli)
          : await renderUsage(subcommand, mainCli),
      );
      return;
    }
    if (rawArgs.length === 1 && head !== undefined && VERSION_FLAGS.has(head)) {
      nodeUi.out(cliVersion());
      return;
    }

    // Commands are dispatched EXPLICITLY because Citty's nested
    // `runCommand(subCommand, ...)` discards the subcommand's return value;
    // this module owns exit-code mapping, so it cannot depend on propagation
    // it does not control.
    const subcommand = head !== undefined ? COMMANDS[head] : undefined;
    if (subcommand === undefined) {
      nodeUi.out(await renderUsage(mainCli));
      nodeUi.err("klyro: unknown or missing command. Run 'klyro --help' to list commands.");
      process.exitCode = 2;
      return;
    }
    validateCommandArgs(head, rawArgs.slice(1));
    const exitCode = await runCommand(subcommand, { rawArgs: rawArgs.slice(1) });
    // Citty wraps handler results as `{ result }`.
    const code = exitCode?.result;
    if (typeof code === "number") {
      process.exitCode = code;
    }
  } catch (error) {
    if (error instanceof UsageError) {
      nodeUi.err(`klyro: ${error.message}`);
      nodeUi.err("Run 'klyro <command> --help' for usage.");
      process.exitCode = 2;
      return;
    }
    const message = error instanceof Error ? error.message : String(error);
    nodeUi.err(`klyro: unexpected error: ${message}`);
    if (process.env.KLYRO_VERBOSE === "1" && error instanceof Error && error.stack !== undefined) {
      // Unexpected defects stay distinguishable in verbose diagnostics
      // (PRD terminal behavior); expected typed failures never print traces.
      nodeUi.err(error.stack);
    }
    process.exitCode = 1;
  }
}

/**
 * Citty intentionally tolerates unknown tokens when a command has a
 * positional argument. Validate the raw command line first so typos cannot be
 * mistaken for a path, and so extra positional arguments fail loudly.
 */
function validateCommandArgs(command: string, args: ReadonlyArray<string>): void {
  const options = COMMAND_OPTIONS[command];
  if (options === undefined) return;

  let positionalCount = 0;
  for (let index = 0; index < args.length; index += 1) {
    const token = args[index];
    if (token === undefined) continue;
    if (token === "--") {
      positionalCount += args.length - index - 1;
      break;
    }
    if (!token.startsWith("-")) {
      positionalCount += 1;
      if (positionalCount > 1) {
        throw new UsageError(`Unexpected extra positional argument: ${token}.`);
      }
      continue;
    }
    if (!token.startsWith("--")) {
      throw new UsageError(`Unknown option: ${token}.`);
    }

    const equalsIndex = token.indexOf("=");
    const optionName = token.slice(2, equalsIndex === -1 ? undefined : equalsIndex);
    const kind = options[optionName];
    if (kind === undefined) {
      throw new UsageError(`Unknown option: --${optionName}.`);
    }

    if (kind === "boolean") {
      if (equalsIndex !== -1) {
        throw new UsageError(`Option --${optionName} does not accept a value.`);
      }
      continue;
    }

    if (equalsIndex !== -1) {
      if (token.slice(equalsIndex + 1).trim().length === 0) {
        throw new UsageError(`Option --${optionName} requires a value.`);
      }
      continue;
    }

    const value = args[index + 1];
    if (value === undefined || value === "--" || value.startsWith("-")) {
      throw new UsageError(`Option --${optionName} requires a value.`);
    }
    index += 1;
  }

  if (positionalCount > 1) {
    throw new UsageError("Only one positional argument is accepted for this command.");
  }
}

void bootstrap();
