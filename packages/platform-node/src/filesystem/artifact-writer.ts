/**
 * Safe artifact writing (PRD "Safe Filesystem Behavior", US-06).
 *
 * Contract:
 * - every destination is validated and inspected BEFORE the first write;
 * - overwrite decisions follow an explicit {@link OverwritePolicy}; the
 *   default refuses to touch any existing file;
 * - each file is written to a unique temporary sibling and atomically renamed
 *   onto its target, so no partially written file is ever observable at the
 *   target path; temporary residue is cleaned up on failure;
 * - files Klyro does not own (no managed marker on the first line) are only
 *   replaceable under the explicit `"force"` policy — unexpected user files
 *   are preserved by every other mode.
 */
import { Effect, Result } from "effect";
import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import type { ArtifactSet } from "@klyro/core/schema/artifact-set";
import {
  ensureContainedPath,
  parentDirectoryOf,
  resolveWithinRoot,
} from "#filesystem/path-safety.ts";
import { isManagedContent } from "#filesystem/owned-file.ts";
import {
  FileWriteError,
  OverwriteConflictError,
  UnsafeOutputPathError,
  type OverwriteConflict,
} from "#filesystem/errors.ts";
import { FileSystem, type FileSystemOpError } from "#filesystem/service.ts";
import type { FileSystemOps } from "#filesystem/service.ts";

/**
 * Explicit overwrite policy (US-06: overwrites require an explicit safe
 * policy). `"refuse"` never replaces an existing file; `"overwrite-owned"`
 * replaces files carrying the Klyro managed marker and preserves foreign
 * files; `"force"` replaces anything and must be chosen deliberately by the
 * caller after user confirmation.
 */
export type OverwritePolicy = "refuse" | "overwrite-owned" | "force";

/** A plain-text artifact destined for `<project root>/<path>`. */
export interface TextArtifact {
  readonly path: string;
  readonly content: string;
}

/** One inspected destination, before any write happens. */
export interface PlannedArtifact {
  readonly path: string;
  readonly action: "create" | "overwrite" | "skip";
  /** Whether the existing file is managed by Klyro (marker present). */
  readonly owned: boolean;
}

/** A completed write. Skipped destinations are not reported as written. */
export interface WrittenArtifact {
  readonly path: string;
  readonly action: "create" | "overwrite";
}

/** Everything that can go wrong while planning or writing artifacts. */
export type WriteArtifactsError =
  | UnsafeOutputPathError
  | OverwriteConflictError
  | FileWriteError
  | FileSystemOpError;

/**
 * Convert a canonical `ArtifactSet` (base64 byte content) into text artifacts.
 * The platform boundary owns byte-to-text conversion because core stays
 * environment-free (ADR-0003).
 */
export function artifactSetToTextArtifacts(
  artifacts: ArtifactSet["artifacts"],
): Array<TextArtifact> {
  return artifacts.map((artifact) => ({
    path: artifact.path,
    content: Buffer.from(artifact.content, "base64").toString("utf8"),
  }));
}

/**
 * Full inspection of one destination: the planned action plus BOTH text
 * versions — intended bytes and current on-disk state (`null` when missing).
 * This is the data source for the AD-021 plan manifest's unified diffs.
 */
export interface InspectedArtifact extends PlannedArtifact {
  readonly content: string;
  readonly currentContent: string | null;
}

interface InternalPlan extends InspectedArtifact {}

const planOne = (
  root: string,
  artifact: TextArtifact,
): Effect.Effect<InternalPlan, UnsafeOutputPathError | FileSystemOpError, FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* Effect.service(FileSystem);
    yield* ensureContainedPath(root, artifact.path);
    const resolved = resolveWithinRoot(root, artifact.path);
    if (Result.isFailure(resolved)) return yield* Effect.fail(resolved.failure);
    const kind = yield* fs.pathKind(resolved.success);
    if (kind === "missing") {
      return {
        path: artifact.path,
        action: "create",
        owned: false,
        content: artifact.content,
        currentContent: null,
      };
    }
    // Remaining kind is "file": directories/symlinks/others already failed
    // containment above.
    const existing = yield* fs.readTextFile(resolved.success);
    if (existing === artifact.content) {
      return {
        path: artifact.path,
        action: "skip",
        owned: true,
        content: artifact.content,
        currentContent: existing,
      };
    }
    return {
      path: artifact.path,
      action: "overwrite",
      owned: isManagedContent(existing),
      content: artifact.content,
      currentContent: existing,
    };
  });

/**
 * Inspect every destination without writing: compute the action (`create`,
 * `overwrite`, or byte-identical `skip`) and ownership per artifact, in
 * deterministic input order. This is also the data source for the Phase 4
 * plan manifest (AD-021).
 */
export const planArtifactActions = (
  root: string,
  artifacts: Array<TextArtifact>,
): Effect.Effect<Array<PlannedArtifact>, UnsafeOutputPathError | FileSystemOpError, FileSystem> =>
  Effect.map(
    Effect.forEach(artifacts, (artifact) => planOne(root, artifact)),
    (plans) => plans.map(({ path, action, owned }): PlannedArtifact => ({ path, action, owned })),
  );

/**
 * Inspect every destination without writing, keeping both text versions of
 * each artifact (intended and current on-disk state). Nothing is written;
 * see {@link writeArtifacts} for the mutating counterpart.
 */
export const inspectArtifacts = (
  root: string,
  artifacts: Array<TextArtifact>,
): Effect.Effect<Array<InspectedArtifact>, UnsafeOutputPathError | FileSystemOpError, FileSystem> =>
  Effect.forEach(artifacts, (artifact) => planOne(root, artifact));

/**
 * Write a complete artifact set under the given policy. All planning and
 * policy checks happen before the first byte is written, so a refusal or
 * failure leaves the destination tree untouched apart from cleaned-up
 * temporary files.
 */
export const writeArtifacts = (
  root: string,
  artifacts: Array<TextArtifact>,
  options: { readonly policy?: OverwritePolicy } = {},
): Effect.Effect<Array<WrittenArtifact>, WriteArtifactsError, FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* Effect.service(FileSystem);
    const policy = options.policy ?? "refuse";
    const plans: Array<InternalPlan> = yield* Effect.forEach(artifacts, (artifact) =>
      planOne(root, artifact),
    );

    const conflicts: Array<OverwriteConflict> = [];
    for (const plan of plans) {
      if (plan.action !== "overwrite") continue;
      if (policy === "force") continue;
      if (policy === "overwrite-owned" && plan.owned) continue;
      conflicts.push({ path: plan.path, owned: plan.owned });
    }
    if (conflicts.length > 0) {
      return yield* Effect.fail(new OverwriteConflictError({ conflicts }));
    }

    const written: Array<WrittenArtifact> = [];
    for (const plan of plans) {
      if (plan.action === "skip") continue;
      const resolved = resolveWithinRoot(root, plan.path);
      if (resolved._tag === "Failure") return yield* Effect.fail(resolved.failure);
      yield* fs.ensureDirectory(parentDirectoryOf(root, plan.path));
      const temporary = `${resolved.success}.${randomUUID()}.klyro-tmp`;
      const failure = yield* atomicWrite(fs, temporary, resolved.success, plan.content);
      if (failure !== undefined) return yield* Effect.fail(failure);
      written.push({ path: plan.path, action: plan.action });
    }
    return written;
  });

/**
 * Write the temporary file and rename it onto the target; on any failure the
 * temporary file is removed best-effort and the error is wrapped as
 * {@link FileWriteError}. Succeeds with `undefined` on success.
 */
const atomicWrite = (
  fs: FileSystemOps,
  temporaryPath: string,
  targetPath: string,
  content: string,
): Effect.Effect<FileWriteError | undefined, FileSystemOpError> =>
  fs.writeTextFile(temporaryPath, content).pipe(
    Effect.flatMap(() => fs.renamePath(temporaryPath, targetPath)),
    Effect.map(() => undefined),
    Effect.catch((opError) =>
      fs.removePath(temporaryPath).pipe(
        Effect.orElseSucceed(() => undefined),
        Effect.map(() => new FileWriteError({ path: targetPath, cause: opError.cause })),
      ),
    ),
  );
