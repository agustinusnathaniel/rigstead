/**
 * `klyro generate <spec> [--out dir] [--overwrite-owned] [--force] [--json]`
 * (US-02, US-06): validate before writing, render the complete ArtifactSet
 * in memory (failures precede the first byte), then apply it under an
 * explicit overwrite policy. Without a policy flag Klyro refuses to replace
 * any existing file; `--overwrite-owned` replaces files carrying the Klyro
 * managed marker while preserving foreign files; `--force` replaces anything
 * and must be chosen deliberately. Requires no TTY.
 */
import { defineCommand } from "citty";
import { exitCodeFor } from "@klyro/platform-node/app/errors";
import { runComposeGenerationWorkflow } from "@klyro/platform-node/app/shell";
import { resolveNodePath } from "@klyro/platform-node/node/file-system";
import type { OverwritePolicy } from "@klyro/platform-node/filesystem/artifact-writer";
import { cliCatalog, curatedComposeProfile } from "#app/context.ts";
import { runAppEffect } from "#app/run.ts";
import { resolveConfigPath } from "#app/usage.ts";
import { nodeUi, type Ui } from "#app/ui.ts";
import { formatDiagnostic, toDiagnosticRecord } from "#presenters/diagnostics.ts";
import { renderGenerateHuman, renderGenerateJson } from "#presenters/manifest.ts";

export interface GenerateOptions {
  readonly specPath: string;
  readonly outDir: string;
  readonly policy: OverwritePolicy;
  readonly json: boolean;
}

export async function executeGenerate(options: GenerateOptions, ui: Ui = nodeUi): Promise<number> {
  const outDir = resolveNodePath(options.outDir);
  const outcome = await runAppEffect(
    runComposeGenerationWorkflow(cliCatalog, curatedComposeProfile(), options.specPath, outDir, {
      policy: options.policy,
    }),
  );

  if (outcome._tag === "Failed") {
    if (options.json) {
      ui.err(
        JSON.stringify(
          { generated: false, diagnostics: [toDiagnosticRecord(outcome.error)] },
          null,
          2,
        ),
      );
    } else {
      ui.err(formatDiagnostic(outcome.error));
    }
    if (!options.json && outcome.error._tag === "OverwriteConflictError") {
      // Actionable guidance for the most common refusal (US-06).
      ui.err(
        options.policy === "refuse"
          ? "hint: re-run with --overwrite-owned to replace managed files, or --force to replace every conflicting file."
          : "hint: the conflicting file is foreign-owned; re-run with --force to replace it.",
      );
    }
    return exitCodeFor(outcome.error);
  }

  const written = outcome.value.written.map(({ path, action }) => ({ path, action }));
  ui.out(options.json ? renderGenerateJson(outDir, written) : renderGenerateHuman(outDir, written));
  return 0;
}

export const generateCommand = defineCommand({
  meta: {
    name: "generate",
    description: "Generate the deployment project from a specification. Non-interactive.",
  },
  args: {
    spec: {
      type: "positional",
      description: "Path to the klyro.yaml specification file",
      required: false,
    },
    config: {
      type: "string",
      description: "Path to the klyro.yaml specification file (alias for SPEC)",
    },
    out: {
      type: "string",
      description: "Project directory to generate into (default: current directory)",
      default: ".",
    },
    "overwrite-owned": {
      type: "boolean",
      description: "Replace files Klyro generated before (managed marker); keep foreign files",
    },
    force: {
      type: "boolean",
      description: "Replace every conflicting file, including ones Klyro does not own",
    },
    json: {
      type: "boolean",
      description: "Machine-readable summary of written paths",
    },
  },
  async run(context) {
    const force = context.args.force === true;
    const overwriteOwned = context.args["overwrite-owned"] === true;
    return executeGenerate({
      specPath: resolveConfigPath(context.args.spec, context.args.config),
      outDir: String(context.args.out ?? "."),
      policy: force ? "force" : overwriteOwned ? "overwrite-owned" : "refuse",
      json: context.args.json === true,
    });
  },
});
