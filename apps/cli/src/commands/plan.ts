/**
 * `klyro plan <spec> [--out dir] [--json]` (AD-021): resolve a valid
 * specification, render the complete ArtifactSet in memory, and report the
 * deterministic artifact manifest — per-artifact path, action
 * (`create|overwrite|skip`), ownership, and a unified diff against the
 * current on-disk state (empty for `create`). NO writes of any kind happen:
 * every operation is a read-only inspection, so repeated runs on identical
 * inputs and disk state are byte-stable.
 */
import { Effect } from "effect";
import { defineCommand } from "citty";
import { exitCodeFor } from "@klyro/platform-node/app/errors";
import { planManifestForArtifactSet } from "@klyro/platform-node/filesystem/artifact-plan";
import { resolveNodePath } from "@klyro/platform-node/node/file-system";
import { cliPipeline } from "../app/context.ts";
import { runAppEffect } from "../app/run.ts";
import { requirePositional } from "../app/usage.ts";
import { nodeUi, type Ui } from "../app/ui.ts";
import { formatDiagnostic } from "../presenters/diagnostics.ts";
import { renderPlanHuman, renderPlanJson } from "../presenters/manifest.ts";

export interface PlanOptions {
  readonly specPath: string;
  readonly outDir: string;
  readonly json: boolean;
}

export async function executePlan(options: PlanOptions, ui: Ui = nodeUi): Promise<number> {
  const pipeline = cliPipeline();
  const outDir = resolveNodePath(options.outDir);

  const outcome = await runAppEffect(
    Effect.gen(function* () {
      const spec = yield* pipeline.loadSpec(options.specPath);
      const stack = yield* pipeline.resolve(spec);
      const plan = yield* pipeline.generate.plan(stack);
      const artifacts = yield* pipeline.generate.render(plan);
      const manifest = yield* planManifestForArtifactSet(outDir, artifacts);
      return { stack, plan, manifest };
    }),
  );

  if (outcome._tag === "Failed") {
    ui.err(formatDiagnostic(outcome.error));
    return exitCodeFor(outcome.error);
  }

  const data = {
    stackName: outcome.value.stack.stackName,
    plan: outcome.value.plan,
    stack: outcome.value.stack,
    outDir,
    artifacts: outcome.value.manifest,
  };
  ui.out(options.json ? renderPlanJson(data) : renderPlanHuman(data));
  return 0;
}

export const planCommand = defineCommand({
  meta: {
    name: "plan",
    description:
      "Show what Klyro would generate: a deterministic per-file manifest with unified diffs. Never writes.",
  },
  args: {
    spec: {
      type: "positional",
      description: "Path to the klyro.yaml specification file",
      required: false,
    },
    out: {
      type: "string",
      description: "Project directory to compare against (default: current directory)",
      default: ".",
    },
    json: {
      type: "boolean",
      description: "Machine-readable manifest without terminal decoration",
    },
  },
  async run(context) {
    return executePlan({
      specPath: requirePositional(context.args.spec, "the specification file path"),
      outDir: String(context.args.out ?? "."),
      json: context.args.json === true,
    });
  },
});
