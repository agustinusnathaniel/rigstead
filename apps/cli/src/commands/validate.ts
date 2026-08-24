/**
 * `klyro validate <spec>` (PRD Command Responsibilities): decode and resolve
 * a specification against the curated catalog WITHOUT writing anything.
 * Success prints a confirmation to stdout; failures print stable diagnostics
 * (`code [path]: message`) to stderr with the mapped exit code. `--json`
 * switches the respective channel's payload to machine-readable output while
 * keeping the stdout=results / stderr=errors discipline.
 */
import { defineCommand } from "citty";
import { exitCodeFor, type AppError } from "@klyro/platform-node/app/errors";
import { runValidateWorkflow } from "@klyro/platform-node/app/shell";
import { cliCatalog } from "#app/context.ts";
import { runAppEffect } from "#app/run.ts";
import { resolveConfigPath } from "#app/usage.ts";
import { nodeUi, type Ui } from "#app/ui.ts";
import { formatDiagnostic, toDiagnosticRecord } from "#presenters/diagnostics.ts";

export interface ValidateOptions {
  readonly specPath: string;
  readonly json: boolean;
}

export async function executeValidate(options: ValidateOptions, ui: Ui = nodeUi): Promise<number> {
  const outcome = await runAppEffect(runValidateWorkflow(cliCatalog, options.specPath));
  if (outcome._tag === "Failed") {
    const error: AppError = outcome.error;
    if (options.json) {
      ui.err(JSON.stringify({ valid: false, diagnostics: [toDiagnosticRecord(error)] }, null, 2));
    } else {
      ui.err(formatDiagnostic(error));
    }
    return exitCodeFor(error);
  }

  const stack = outcome.value;
  if (options.json) {
    ui.out(
      JSON.stringify(
        {
          valid: true,
          stackName: stack.stackName,
          providers: stack.selectedProviders,
          requiredSecrets: stack.requiredSecrets.map((secret) => secret.environment),
          warnings: stack.warnings,
        },
        null,
        2,
      ),
    );
  } else {
    ui.out(
      `OK "${stack.stackName}" is valid (${stack.selectedProviders.length} provider(s), ` +
        `${stack.requiredSecrets.length} secret reference(s) by name).`,
    );
  }
  return 0;
}

export const validateCommand = defineCommand({
  meta: {
    name: "validate",
    description: "Validate a stack specification without generating files.",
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
    json: {
      type: "boolean",
      description: "Machine-readable output (diagnostics on failure go to stderr)",
    },
  },
  async run(context) {
    return executeValidate({
      specPath: resolveConfigPath(context.args.spec, context.args.config),
      json: context.args.json === true,
    });
  },
});
