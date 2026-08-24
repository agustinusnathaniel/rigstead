/**
 * `klyro create [dir]` (US-01): guided or flag-driven creation of a portable
 * `klyro.yaml`. Both flows produce the same {@link CreateSelections} plain
 * data, decode it through THE canonical decoder, resolve it against the
 * curated catalog, and only then write the single spec file through the safe
 * artifact writer — unsupported combinations therefore fail BEFORE any write.
 *
 * Terminal contract:
 * - prompts run only when stdin is a TTY and required flags are missing;
 * - a non-TTY run with missing required flags fails fast with usage guidance
 *   (never hangs, US-02);
 * - cancellation maps to exit 130 with nothing written;
 * - an existing klyro.yaml is replaced only after an interactive confirm or
 *   an explicit `--yes`.
 */
import { Effect } from "effect";
import { defineCommand } from "citty";
import { fileWriteErrorFrom, exitCodeFor } from "@klyro/platform-node/app/errors";
import { resolveValidatedSpec } from "@klyro/platform-node/app/shell";
import {
  writeArtifacts,
  type WrittenArtifact,
} from "@klyro/platform-node/filesystem/artifact-writer";
import { FileSystem } from "@klyro/platform-node/filesystem/service";
import { PlanInspectionError } from "@klyro/platform-node/filesystem/errors";
import { serializeStackSpecYaml } from "@klyro/platform-node/yaml/stringify-stack-spec";
import { cliCatalog } from "../app/context.ts";
import { runAppEffect } from "../app/run.ts";
import { UsageError } from "../app/usage.ts";
import { nodeUi, type Ui } from "../app/ui.ts";
import { clackIo, CANCELLED, type WizardIo } from "../prompts/io.ts";
import {
  buildStackSpec,
  collectSelectionsInteractively,
  selectionsFromFlags,
  suggestStackName,
  type CreateSelections,
} from "../prompts/selections.ts";
import { formatDiagnostic } from "../presenters/diagnostics.ts";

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

  // ---- 3. overwrite confirmation (before ANY pipeline work) -----------
  const inspected = await runAppEffect(inspectSpecPath(specPath));
  if (inspected._tag === "Failed") {
    ui.err(formatDiagnostic(inspected.error));
    return exitCodeFor(inspected.error);
  }
  const exists = inspected.value;
  let policy: "refuse" | "force" = "refuse";
  if (exists) {
    if (options.yes) {
      policy = "force";
    } else if (interactive) {
      const answer = await io.confirm({
        message: `"${specPath}" already exists. Overwrite it?`,
        initialValue: false,
      });
      if (answer === CANCELLED) {
        ui.err("Cancelled. Nothing was written.");
        return EXIT_CANCELLED;
      }
      if (!answer) {
        ui.err(`Aborted. "${specPath}" was left untouched.`);
        return 0;
      }
      policy = "force";
    }
    // Non-interactive without --yes: fall through with "refuse"; the writer
    // detects the conflict before writing and reports KL-FS-002.
  }

  // ---- 4. resolve, then write (unsupported combos fail BEFORE writes) --
  const outcome = await runAppEffect(
    Effect.gen(function* () {
      yield* resolveValidatedSpec(spec, cliCatalog);
      const written = yield* writeArtifacts(
        targetDir,
        [{ path: SPEC_FILE_NAME, content: serializeStackSpecYaml(spec) }],
        { policy },
      ).pipe(
        // SEAM NORMALIZATION: raw writer op failures become typed
        // FileWriteErrors before reaching exit-code mapping.
        Effect.catchTag("FileSystemOpError", (error) => Effect.fail(fileWriteErrorFrom(error))),
      );
      return written;
    }),
  );

  if (outcome._tag === "Failed") {
    ui.err(formatDiagnostic(outcome.error));
    if (outcome.error._tag === "OverwriteConflictError") {
      ui.err("hint: re-run with --yes to replace the existing specification.");
    }
    return exitCodeFor(outcome.error);
  }

  reportWritten(outcome.value, ui);
  ui.out(`Next: review the plan with \`klyro plan ${specPath}\`.`);
  return 0;
}

/**
 * Read-only existence check for the target spec. Raw op failures are
 * normalized to {@link PlanInspectionError} at this seam (exit-code totality).
 */
const inspectSpecPath = (
  specPath: string,
): Effect.Effect<boolean, PlanInspectionError, FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem;
    const kind = yield* fs.pathKind(specPath);
    return kind !== "missing";
  }).pipe(
    Effect.catchTag("FileSystemOpError", (error) =>
      Effect.fail(new PlanInspectionError({ path: error.path, cause: error.cause })),
    ),
  );

function basenameOf(directory: string): string {
  const trimmed = directory.replace(/\/+$/, "");
  const index = trimmed.lastIndexOf("/");
  return index === -1 ? trimmed : trimmed.slice(index + 1);
}

function reportWritten(written: Array<WrittenArtifact>, ui: Ui): void {
  for (const artifact of written) {
    ui.out(`  ${artifact.action.padEnd(10)}${artifact.path}`);
  }
}

export const createCommand = defineCommand({
  meta: {
    name: "create",
    description: "Create a portable stack specification (klyro.yaml), interactively or from flags.",
  },
  args: {
    dir: {
      type: "positional",
      description: "Project directory to write klyro.yaml into (default: current directory)",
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
      description: "Accept defaults and overwrite an existing klyro.yaml without prompting",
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
