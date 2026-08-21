/**
 * Application shell: the Effect workflow orchestrating the shared core
 * (PRD Phase 3 deliverable; Selective Effect v4 Policy — Effect owns effects,
 * typed failures, and workflow composition, while the domain stays pure).
 *
 * Pipeline stages:
 *
 *     load spec (YAML text → plain values → canonical decode)
 *       → validate + resolve (pure core resolver)
 *         → [plan / render / write hooks: Phases 4–5]
 *
 * Later phases extend the stage record returned by {@link defaultPipeline}
 * with plan/generate stages; this phase wires and verifies everything up to a
 * fully resolved stack. Every failure is a member of the typed application
 * error union (`AppError` in `@klyro/platform-node/app/errors`) carrying a
 * stable diagnostic code mappable to CLI exit codes.
 */
import { Effect } from "effect";
import type { Binding } from "@klyro/core/schema/binding";
import type { ProviderDescriptor } from "@klyro/core/schema/provider";
import type { ResolvedStack } from "@klyro/core/schema/resolved-stack";
import type { StackSpec } from "@klyro/core/schema/stack-spec";
import { resolveStack } from "@klyro/core/resolve";
import {
  loadStackSpec,
  type ConfigDecodeError,
  type YamlParseError,
} from "../yaml/load-stack-spec.ts";
import { FileSystem } from "../filesystem/service.ts";
import {
  ConfigReadError,
  ResolutionConflictError,
  ResolutionFailedError,
  configReadErrorFrom,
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
 * The ordered workflow stages. Phase 4 inserts plan/render stages between
 * `resolve` and any write-bearing stage; Phase 5 maps terminal presentation
 * on top without touching these definitions.
 */
export interface StackPipeline {
  readonly loadSpec: (configPath: string) => Effect.Effect<StackSpec, LoadSpecError, FileSystem>;
  readonly resolve: (spec: StackSpec) => Effect.Effect<ResolvedStack, ResolveError>;
}

/**
 * The standard pipeline over an injected catalog. Filesystem read failures
 * are normalized to {@link ConfigReadError} here so every stage error already
 * belongs to the stable application taxonomy.
 */
export function defaultPipeline(catalog: StackCatalog): StackPipeline {
  return {
    loadSpec: (configPath) =>
      // Only low-level read failures become ConfigReadError; parse and decode
      // failures pass through with their own stable codes.
      loadStackSpec(configPath).pipe(
        Effect.catchTag("FileSystemOpError", (error) => Effect.fail(configReadErrorFrom(error))),
      ),
    resolve: (spec) => resolveValidatedSpec(spec, catalog),
  };
}

/**
 * Execute a pipeline end-to-end: load → validate → resolve. Requires only the
 * `FileSystem` service, so tests provide a fake layer and production provides
 * the Node layer.
 */
export const runPipeline = (
  pipeline: StackPipeline,
  configPath: string,
): Effect.Effect<ResolvedStack, LoadSpecError | ResolveError, FileSystem> =>
  Effect.flatMap(pipeline.loadSpec(configPath), pipeline.resolve);

/** Convenience entry point: the default pipeline for `catalog` on `configPath`. */
export const runValidateWorkflow = (
  catalog: StackCatalog,
  configPath: string,
): Effect.Effect<ResolvedStack, LoadSpecError | ResolveError, FileSystem> =>
  runPipeline(defaultPipeline(catalog), configPath);
