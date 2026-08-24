/**
 * Application shell: the Effect workflow orchestrating the shared core
 * (PRD Phase 3/4 deliverables; Selective Effect v4 Policy — Effect owns
 * effects, typed failures, and workflow composition, while the domain stays
 * pure).
 *
 * Pipeline stages:
 *
 *     load spec (YAML text → plain values → canonical decode)
 *       → validate + resolve (pure core resolver)
 *         → plan (pure Compose planner → DeploymentPlan)
 *           → render (pure renderer → complete ArtifactSet)
 *             → write (safe platform writer; all-or-nothing policy checks)
 *
 * `plan`/`render` are pure functions from `@klyro/renderer-compose`; the
 * write stage uses the safe artifact writer below. Rendering always completes
 * before mutation begins, so failures never leave half-generated projects.
 *
 * Every failure is a member of the typed application error union (`AppError`
 * in `@klyro/platform-node/app/errors`) carrying a stable diagnostic code
 * mappable to CLI exit codes. Raw `FileSystemOpError`s raised by the writer
 * are normalized to `FileWriteError` at the stage seam so `exitCodeFor`
 * stays total over everything this workflow can emit.
 */
import { Effect } from "effect";
import type { Binding } from "@klyro/core/schema/binding";
import type { ProviderDescriptor } from "@klyro/core/schema/provider";
import type { DeploymentPlan } from "@klyro/core/schema/deployment-plan";
import type { ArtifactSet } from "@klyro/core/schema/artifact-set";
import type { ResolvedStack } from "@klyro/core/schema/resolved-stack";
import type { StackSpec } from "@klyro/core/schema/stack-spec";
import { resolveStack } from "@klyro/core/resolve";
import { createDeploymentPlan } from "@klyro/renderer-compose/plan/create-deployment-plan";
import { renderArtifacts } from "@klyro/renderer-compose/render/render-artifacts";
import type { ComposeDeploymentProfile } from "@klyro/renderer-compose/model/profile";
import {
  loadStackSpec,
  type ConfigDecodeError,
  type YamlParseError,
} from "../yaml/load-stack-spec.ts";
import { FileSystem } from "../filesystem/service.ts";
import {
  artifactSetToTextArtifacts,
  writeArtifacts,
  type OverwritePolicy,
  type WrittenArtifact,
} from "../filesystem/artifact-writer.ts";
import type {
  FileWriteError,
  OverwriteConflictError,
  UnsafeOutputPathError,
} from "../filesystem/errors.ts";
import {
  ConfigReadError,
  PlanFailedError,
  RenderFailedError,
  ResolutionConflictError,
  ResolutionFailedError,
  configReadErrorFrom,
  fileWriteErrorFrom,
} from "./errors.ts";

/** The curated knowledge a workflow resolves against (injected, not global). */
export interface StackCatalog {
  readonly descriptors: Iterable<ProviderDescriptor>;
  readonly bindings: Iterable<Binding>;
}

/** Failures of the load-spec stage (`KL-CFG-*`, exit-code category 2). */
export type LoadSpecError = ConfigReadError | YamlParseError | ConfigDecodeError;

/** Failures of the validate/resolve stage (`KL-RES-*`, exit-code category 3). */
export type ResolveError = ResolutionFailedError | ResolutionConflictError;

/**
 * Failures of the plan/render/write stages (exit-code category 4). The raw
 * `FileSystemOpError` of the artifact writer is deliberately absent: it is
 * normalized into {@link FileWriteError} at the stage seam.
 */
export type GenerateStageError =
  | PlanFailedError
  | RenderFailedError
  | UnsafeOutputPathError
  | OverwriteConflictError
  | FileWriteError;

/**
 * Run the pure resolver inside the typed error channel: core diagnostics are
 * preserved verbatim behind {@link ResolutionFailedError}, and a resolved
 * stack that still carries unresolved conflicts fails validation before any
 * downstream stage can exist (Architecture Principle 15).
 */
export const resolveValidatedSpec = (
  spec: StackSpec,
  catalog: StackCatalog,
): Effect.Effect<ResolvedStack, ResolveError> =>
  Effect.gen(function* () {
    const result = resolveStack(spec, catalog.descriptors, catalog.bindings);
    if (result._tag === "Failure") {
      return yield* Effect.fail(new ResolutionFailedError(result.failure));
    }
    if (result.success.unresolvedConflicts.length > 0) {
      return yield* Effect.fail(new ResolutionConflictError(result.success.unresolvedConflicts));
    }
    return result.success;
  });

/**
 * The ordered workflow stages. `generate` carries the Phase 4 deployment
 * stages and is present only when a deployment profile is configured;
 * validate-only pipelines stop after `resolve`.
 */
export interface StackPipeline {
  readonly loadSpec: (configPath: string) => Effect.Effect<StackSpec, LoadSpecError, FileSystem>;
  readonly resolve: (spec: StackSpec) => Effect.Effect<ResolvedStack, ResolveError>;
  readonly generate?: GenerateStages | undefined;
}

/** Plan → render → write stages over an injected deployment profile. */
export interface GenerateStages {
  readonly plan: (stack: ResolvedStack) => Effect.Effect<DeploymentPlan, PlanFailedError>;
  readonly render: (plan: DeploymentPlan) => Effect.Effect<ArtifactSet, RenderFailedError>;
  /**
   * Apply a COMPLETE ArtifactSet under an explicit overwrite policy.
   * Failures are normalized app errors only — no raw op errors escape.
   */
  readonly write: (
    projectRoot: string,
    artifacts: ArtifactSet,
    options?: { readonly policy?: OverwritePolicy },
  ) => Effect.Effect<Array<WrittenArtifact>, GenerateStageError, FileSystem>;
}

/**
 * The standard pipeline over an injected catalog. Filesystem read failures
 * are normalized to {@link ConfigReadError} here so every stage error already
 * belongs to the stable application taxonomy.
 *
 * Passing {@link options.profile} wires the Phase 4 Compose generation stages
 * (plan → render → write); without it the pipeline validates only.
 */
export function defaultPipeline(
  catalog: StackCatalog,
  options: { readonly profile?: ComposeDeploymentProfile } = {},
): StackPipeline {
  return {
    loadSpec: (configPath) =>
      // Only low-level read failures become ConfigReadError; parse and decode
      // failures pass through with their own stable codes.
      loadStackSpec(configPath).pipe(
        Effect.catchTag("FileSystemOpError", (error) => Effect.fail(configReadErrorFrom(error))),
      ),
    resolve: (spec) => resolveValidatedSpec(spec, catalog),
    ...(options.profile === undefined
      ? {}
      : {
          generate: composeGenerateStages(options.profile),
        }),
  };
}

/**
 * Build the Phase 4 generation stages for a Compose deployment profile:
 * pure planner + pure renderer from `@klyro/renderer-compose`, plus the safe
 * platform writer with its raw op failures normalized at this seam.
 */
export function composeGenerateStages(profile: ComposeDeploymentProfile): GenerateStages {
  return {
    plan: (stack) =>
      Effect.suspend(() => {
        const planned = createDeploymentPlan(stack, profile);
        return planned._tag === "Failure"
          ? Effect.fail(new PlanFailedError(planned.failure))
          : Effect.succeed(planned.success);
      }),
    render: (plan) =>
      Effect.suspend(() => {
        const rendered = renderArtifacts(plan);
        return rendered._tag === "Failure"
          ? Effect.fail(new RenderFailedError(rendered.failure))
          : Effect.succeed(rendered.success);
      }),
    write: (projectRoot, artifacts, options) =>
      // SEAM NORMALIZATION: every low-level FileSystemOpError raised while
      // planning or applying writes becomes a typed FileWriteError BEFORE it
      // can reach exitCodeFor (see fileWriteErrorFrom). Unsafe-path,
      // overwrite-conflict, and write failures pass through unchanged.
      writeArtifacts(projectRoot, artifactSetToTextArtifacts(artifacts.artifacts), options).pipe(
        Effect.catchTag("FileSystemOpError", (error) => Effect.fail(fileWriteErrorFrom(error))),
      ),
  };
}

/**
 * Execute the validation pipeline: load → validate → resolve. Requires only
 * the `FileSystem` service, so tests provide a fake layer and production
 * provides the Node layer.
 */
export const runPipeline = (
  pipeline: StackPipeline,
  configPath: string,
): Effect.Effect<ResolvedStack, LoadSpecError | ResolveError, FileSystem> =>
  Effect.flatMap(pipeline.loadSpec(configPath), pipeline.resolve);

/** Everything the full generation workflow reports on success. */
export interface GeneratedProject {
  readonly stack: ResolvedStack;
  readonly plan: DeploymentPlan;
  readonly artifacts: ArtifactSet;
  readonly written: Array<WrittenArtifact>;
}

/** All typed failures the six-stage generation workflow can emit. */
export type GenerateWorkflowError = LoadSpecError | ResolveError | GenerateStageError;

/**
 * Execute the complete pipeline: load → validate → resolve → plan → render →
 * write. Rendering completes before the first byte is written; write-policy
 * refusals leave the destination untouched.
 */
export const runGenerateWorkflow = (
  pipeline: StackPipeline & { readonly generate: GenerateStages },
  configPath: string,
  projectRoot: string,
  options: { readonly policy?: OverwritePolicy } = {},
): Effect.Effect<GeneratedProject, GenerateWorkflowError, FileSystem> =>
  Effect.gen(function* () {
    const spec = yield* pipeline.loadSpec(configPath);
    const stack = yield* pipeline.resolve(spec);
    const plan = yield* pipeline.generate.plan(stack);
    const artifacts = yield* pipeline.generate.render(plan);
    const written = yield* pipeline.generate.write(projectRoot, artifacts, options);
    return { stack, plan, artifacts, written };
  });

/** Convenience entry point: validate-only workflow for `catalog`. */
export const runValidateWorkflow = (
  catalog: StackCatalog,
  configPath: string,
): Effect.Effect<ResolvedStack, LoadSpecError | ResolveError, FileSystem> =>
  runPipeline(defaultPipeline(catalog), configPath);

/**
 * Convenience entry point: the full six-stage workflow for `catalog` against
 * a Compose deployment profile.
 */
export const runComposeGenerationWorkflow = (
  catalog: StackCatalog,
  profile: ComposeDeploymentProfile,
  configPath: string,
  projectRoot: string,
  options: { readonly policy?: OverwritePolicy } = {},
): Effect.Effect<GeneratedProject, GenerateWorkflowError, FileSystem> => {
  const pipeline: StackPipeline & { readonly generate: GenerateStages } = {
    ...defaultPipeline(catalog),
    generate: composeGenerateStages(profile),
  };
  return runGenerateWorkflow(pipeline, configPath, projectRoot, options);
};
