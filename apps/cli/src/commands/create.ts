/**
 * `klyro create [dir]` (US-01): guided or flag-driven creation of a portable
 * `klyro.yaml` and its deployment project. Both flows produce the same
 * {@link CreateSelections} plain data, decode it through THE canonical
 * decoder, resolve and render it through the complete generation workflow,
 * and only then write one preflighted artifact set — unsupported combinations
 * therefore fail BEFORE any write.
 *
 * Terminal contract:
 * - prompts run only when stdin is a TTY and required flags are missing;
 * - a non-TTY run with missing required flags fails fast with usage guidance
 *   (never hangs, US-02);
 * - cancellation maps to exit 130 with nothing written;
 * - an existing project is replaced only after an interactive confirm or an
 *   explicit `--yes`; the confirmation states that every conflicting output
 *   artifact is covered by that policy.
 */
import { defineCommand } from "citty";
import { exitCodeFor } from "@klyro/platform-node/app/errors";
import {
  inspectComposeGenerationFromSpecWorkflow,
  runComposeGenerationFromSpecWorkflow,
  type GeneratedProject,
} from "@klyro/platform-node/app/shell";
import { cliCatalog, curatedComposeProfile } from "#app/context.ts";
import { runAppEffect } from "#app/run.ts";
import { UsageError } from "#app/usage.ts";
import { nodeUi, type Ui } from "#app/ui.ts";
import { clackIo, CANCELLED, type WizardIo } from "#prompts/io.ts";
import { renderPlanHuman } from "#presenters/manifest.ts";
import {
  buildStackSpec,
  collectSelectionsInteractively,
  selectionsFromFlags,
  suggestStackName,
  type CreateSelections,
} from "#prompts/selections.ts";
import { formatDiagnostic } from "#presenters/diagnostics.ts";

export interface CreateOptions {
  readonly dir: string;
  readonly flags: Parameters<typeof selectionsFromFlags>[0];
  readonly yes: boolean;
  /** Overrides TTY detection (tests drive the wizard without a real TTY). */
  readonly forceInteractive?: boolean | undefined;
}

/** Exit code for user cancellation (PRD terminal behavior). */
export const EXIT_CANCELLED = 130;

const SPEC_FILE_NAME = "klyro.yaml";

export async function executeCreate(
  options: CreateOptions,
  ui: Ui = nodeUi,
  io: WizardIo = clackIo,
): Promise<number> {
  const targetDir = options.dir;
  const specPath = targetDir.endsWith("/")
    ? `${targetDir}${SPEC_FILE_NAME}`
    : `${targetDir}/${SPEC_FILE_NAME}`;
  const flags = options.flags;
  const interactive = options.forceInteractive === true || process.stdin.isTTY === true;

  // ---- 1. selections -------------------------------------------------
  let selections: CreateSelections;
  if (interactive) {
    const collected = await collectSelectionsInteractively(
      io,
      cliCatalog.descriptors,
      cliCatalog.bindings,
      flags,
      {
        name: suggestStackName(basenameOf(targetDir)),
      },
    );
    if (collected === CANCELLED) {
      ui.err("Cancelled. Nothing was written.");
      return EXIT_CANCELLED;
    }
    selections = collected;
  } else {
    const seeded = selectionsFromFlags(flags);
    const missing: Array<string> = [];
    if (seeded.name === undefined) missing.push("--name <name>");
    if (seeded.runtime === undefined) missing.push("--runtime <provider>");
    if (missing.length > 0 || seeded.name === undefined || seeded.runtime === undefined) {
      throw new UsageError(
        `Missing required selections for non-interactive use: ${missing.join(", ")}. ` +
          "Provide the flags above, or run inside an interactive terminal to be prompted.",
      );
    }
    const { name, runtime } = seeded;
    selections = {
      name,
      runtime,
      memory: seeded.memory,
      interfaces: seeded.interfaces,
      model: seeded.model,
    };
  }

  // ---- 2. canonical decode --------------------------------------------
  const decoded = buildStackSpec(selections, specPath);
  if (decoded._tag === "Failure") {
    ui.err(formatDiagnostic(decoded.failure));
    return exitCodeFor(decoded.failure);
  }
  const spec = decoded.success;

  // ---- 3. complete read-only preflight + overwrite confirmation --------
  // Inspect the complete artifact set, not only klyro.yaml: an existing
  // compose.yaml or generated config is equally destructive if replaced.
  const inspected = await runAppEffect(
    inspectComposeGenerationFromSpecWorkflow(cliCatalog, curatedComposeProfile(), spec, targetDir),
  );
  if (inspected._tag === "Failed") {
    ui.err(formatDiagnostic(inspected.error));
    return exitCodeFor(inspected.error);
  }
  if (interactive) {
    ui.out(
      renderPlanHuman({
        stackName: inspected.value.stack.stackName,
        plan: inspected.value.plan,
        stack: inspected.value.stack,
        outDir: targetDir,
        artifacts: inspected.value.manifest,
      }),
    );
  }
  const conflicts = inspected.value.manifest
    .filter((artifact) => artifact.action === "overwrite")
    .map((artifact) => artifact.path);
  let policy: "refuse" | "force" = "refuse";
  if (conflicts.length > 0) {
    const conflictSummary =
      conflicts.length === 1 && conflicts[0] === SPEC_FILE_NAME
        ? `"${specPath}"`
        : conflicts.map((path) => `"${path}"`).join(", ");
    if (options.yes) {
      policy = "force";
    } else if (interactive) {
      const answer = await io.confirm({
        message:
          `${conflictSummary} already exists. Replace it and any other conflicting ` +
          "generated project files?",
        initialValue: false,
      });
      if (answer === CANCELLED) {
        ui.err("Cancelled. Nothing was written.");
        return EXIT_CANCELLED;
      }
      if (!answer) {
        if (conflicts.length === 1 && conflicts[0] === SPEC_FILE_NAME) {
          ui.err(`Aborted. "${specPath}" was left untouched.`);
        } else {
          ui.err(`Aborted. Conflicting output files were left untouched: ${conflictSummary}.`);
        }
        return 0;
      }
      policy = "force";
    }
    // Non-interactive without --yes: fall through with "refuse"; the writer
    // detects the conflict before writing and reports KL-FS-002.
  }

  // ---- 4. complete generation, then write (all stages before writes) -----
  const outcome = await runAppEffect(
    runComposeGenerationFromSpecWorkflow(cliCatalog, curatedComposeProfile(), spec, targetDir, {
      policy,
    }),
  );

  if (outcome._tag === "Failed") {
    ui.err(formatDiagnostic(outcome.error));
    if (outcome.error._tag === "OverwriteConflictError") {
      ui.err("hint: re-run with --yes to replace conflicting generated files.");
    }
    return exitCodeFor(outcome.error);
  }

  reportWritten(outcome.value.written, ui);
  ui.out(`Next: review the plan with \`klyro plan ${specPath}\`.`);
  return 0;
}

function basenameOf(directory: string): string {
  const trimmed = directory.replace(/\/+$/, "");
  const index = trimmed.lastIndexOf("/");
  return index === -1 ? trimmed : trimmed.slice(index + 1);
}

function reportWritten(written: GeneratedProject["written"], ui: Ui): void {
  for (const artifact of written) {
    ui.out(`  ${artifact.action.padEnd(10)}${artifact.path}`);
  }
}

export const createCommand = defineCommand({
  meta: {
    name: "create",
    description:
      "Create a complete deployment project from a portable klyro.yaml, interactively or from flags.",
  },
  args: {
    dir: {
      type: "positional",
      description: "Project directory to generate into (default: current directory)",
      required: false,
    },
    runtime: {
      type: "string",
      description: "Runtime provider id (e.g. hermes)",
    },
    memory: {
      type: "string",
      description: "Memory provider id, or 'builtin' for the runtime default",
    },
    interfaces: {
      type: "string",
      description: "Comma-separated interface provider ids (e.g. telegram,hermes-webui)",
    },
    "model-provider": {
      type: "string",
      description: "Model provider id (e.g. openrouter), or 'none' to skip",
    },
    model: {
      type: "string",
      description: "Model identifier (requires --model-provider)",
    },
    "credential-env": {
      type: "string",
      description: "Environment variable NAME holding the API key (requires --model-provider)",
    },
    name: {
      type: "string",
      description: "Stack name used in generated files",
    },
    yes: {
      type: "boolean",
      description:
        "Confirm replacement of conflicting generated files without prompting; does not supply missing selections",
    },
  },
  async run(context) {
    const dir = context.args.dir === undefined ? "." : String(context.args.dir);
    return executeCreate({
      dir,
      yes: context.args.yes === true,
      flags: {
        dir,
        runtime: optionalString(context.args.runtime),
        memory: optionalString(context.args.memory),
        interfaces: optionalString(context.args.interfaces),
        modelProvider: optionalString(context.args["model-provider"]),
        model: optionalString(context.args.model),
        credentialEnv: optionalString(context.args["credential-env"]),
        name: optionalString(context.args.name),
        yes: context.args.yes === true,
      },
    });
  },
});

/** Citty string flags arrive as `string | undefined`; booleans are ignored. */
function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}
