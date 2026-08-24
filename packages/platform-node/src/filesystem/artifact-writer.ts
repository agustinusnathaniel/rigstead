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
import { ensureContainedPath, resolveWithinRoot } from "#filesystem/path-safety.ts";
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

interface TransactionEntry {
  readonly plan: InternalPlan;
  readonly targetPath: string;
  readonly temporaryPath: string;
  readonly backupPath: string;
  staged: boolean;
  backupCreated: boolean;
  targetCommitted: boolean;
}

const attempt = <A>(effect: Effect.Effect<A, FileSystemOpError>) =>
  effect.pipe(
    Effect.match({
      onFailure: (error) => ({ _tag: "failure" as const, error }),
      onSuccess: (value) => ({ _tag: "success" as const, value }),
    }),
  );

/**
 * Roll back only paths owned by this transaction. Cleanup is deliberately
 * best-effort: the original typed write failure is more useful to callers
 * than a secondary cleanup failure, and we must never delete an unrelated
 * path while trying to recover.
 */
const rollbackTransaction = (
  fs: FileSystemOps,
  entries: ReadonlyArray<TransactionEntry>,
  createdDirectories: ReadonlyArray<string>,
): Effect.Effect<void, never> =>
  Effect.gen(function* () {
    const pathKindOrMissing = (path: string) =>
      fs.pathKind(path).pipe(Effect.catch(() => Effect.succeed("missing" as const)));
    const removeFileIfPresent = (path: string) =>
      Effect.gen(function* () {
        const kind = yield* pathKindOrMissing(path);
        if (kind === "file" || kind === "symlink") {
          yield* fs.removePath(path).pipe(Effect.catch(() => Effect.succeed(undefined)));
        }
      });

    for (const entry of [...entries].reverse()) {
      if (entry.targetCommitted) {
        yield* removeFileIfPresent(entry.targetPath);
      }
      if (entry.backupCreated) {
        const backupKind = yield* pathKindOrMissing(entry.backupPath);
        if (backupKind === "file" || backupKind === "symlink") {
          yield* fs
            .renamePath(entry.backupPath, entry.targetPath)
            .pipe(Effect.catch(() => Effect.succeed(undefined)));
        }
      }
      if (entry.staged) {
        yield* removeFileIfPresent(entry.temporaryPath);
      }
    }

    for (const directory of [...createdDirectories].reverse()) {
      yield* fs.removeDirectory(directory).pipe(Effect.catch(() => Effect.succeed(undefined)));
    }
  });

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
        owned: isManagedContent(existing),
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
 * Inspect one complete artifact set and reject duplicate destinations before
 * any filesystem mutation. Two entries for the same path would otherwise let
 * a later `create` silently replace an earlier staged file during commit.
 */
const planAll = (
  root: string,
  artifacts: Array<TextArtifact>,
): Effect.Effect<Array<InternalPlan>, UnsafeOutputPathError | FileSystemOpError, FileSystem> =>
  Effect.gen(function* () {
    const seen = new Set<string>();
    for (const artifact of artifacts) {
      if (seen.has(artifact.path)) {
        return yield* Effect.fail(
          new UnsafeOutputPathError({
            path: artifact.path,
            message: `Artifact set contains duplicate destination "${artifact.path}".`,
          }),
        );
      }
      seen.add(artifact.path);
    }
    return yield* Effect.forEach(artifacts, (artifact) => planOne(root, artifact));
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
  Effect.map(planAll(root, artifacts), (plans) =>
    plans.map(({ path, action, owned }): PlannedArtifact => ({ path, action, owned })),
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
  planAll(root, artifacts);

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
    const plans = yield* planAll(root, artifacts);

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

    // Resolve every target before mutating the tree. `planOne` already
    // performs the effectful containment and destination inspection, but
    // keeping the resolved paths here avoids re-deriving them during commit.
    const changingPlans = plans.filter((plan) => plan.action !== "skip");
    const entries: Array<TransactionEntry> = [];
    for (const plan of changingPlans) {
      const resolved = resolveWithinRoot(root, plan.path);
      if (resolved._tag === "Failure") return yield* Effect.fail(resolved.failure);
      entries.push({
        plan,
        targetPath: resolved.success,
        temporaryPath: `${resolved.success}.${randomUUID()}.klyro-tmp`,
        backupPath: `${resolved.success}.${randomUUID()}.klyro-backup`,
        staged: false,
        backupCreated: false,
        targetCommitted: false,
      });
    }

    // Ensure all parent directories before staging. Track only directories
    // observed as missing so rollback cannot remove an existing user folder.
    const directoryCandidates: Array<string> = [];
    const addDirectory = (directory: string): void => {
      if (!directoryCandidates.includes(directory)) directoryCandidates.push(directory);
    };
    const rootForChildren = root.endsWith("/") && root !== "/" ? root.slice(0, -1) : root;
    for (const entry of entries) {
      addDirectory(root);
      const segments = entry.plan.path.split("/");
      let current = rootForChildren;
      for (const segment of segments.slice(0, -1)) {
        current = current === "/" ? `/${segment}` : `${current}/${segment}`;
        addDirectory(current);
      }
    }

    const createdDirectories: Array<string> = [];
    for (const directory of directoryCandidates) {
      const kind = yield* fs.pathKind(directory);
      if (kind === "missing") createdDirectories.push(directory);
    }
    for (const directory of directoryCandidates) {
      const ensured = yield* attempt(fs.ensureDirectory(directory));
      if (ensured._tag === "failure") {
        yield* rollbackTransaction(fs, [], createdDirectories);
        return yield* Effect.fail(ensured.error);
      }
    }

    // Stage every file before changing any destination. A failed stage is
    // recovered through the same transaction path as a failed commit.
    for (const entry of entries) {
      entry.staged = true;
      const staged = yield* attempt(fs.writeTextFile(entry.temporaryPath, entry.plan.content));
      if (staged._tag === "failure") {
        yield* rollbackTransaction(fs, entries, createdDirectories);
        return yield* Effect.fail(
          new FileWriteError({
            path: entry.targetPath,
            cause: staged.error.cause,
            detail: "staging",
          }),
        );
      }
    }

    // Commit in input order. Existing destinations are moved to unique
    // sibling backups first, allowing an earlier commit to be restored if a
    // later backup or target rename fails.
    for (const entry of entries) {
      if (entry.plan.action === "overwrite") {
        const backedUp = yield* attempt(fs.renamePath(entry.targetPath, entry.backupPath));
        if (backedUp._tag === "failure") {
          yield* rollbackTransaction(fs, entries, createdDirectories);
          return yield* Effect.fail(
            new FileWriteError({
              path: entry.targetPath,
              cause: backedUp.error.cause,
              detail: "backup",
            }),
          );
        }
        entry.backupCreated = true;
      }

      const committed = yield* attempt(fs.renamePath(entry.temporaryPath, entry.targetPath));
      if (committed._tag === "failure") {
        yield* rollbackTransaction(fs, entries, createdDirectories);
        return yield* Effect.fail(
          new FileWriteError({
            path: entry.targetPath,
            cause: committed.error.cause,
            detail: "commit",
          }),
        );
      }
      entry.staged = false;
      entry.targetCommitted = true;
    }

    // Backups are no longer needed after every target has committed. Their
    // names are unique and confined to the target's already-validated
    // directory; cleanup failures do not affect the completed write.
    for (const entry of entries) {
      if (!entry.backupCreated) continue;
      yield* fs.removePath(entry.backupPath).pipe(Effect.catch(() => Effect.succeed(undefined)));
    }

    const written: Array<WrittenArtifact> = [];
    for (const entry of entries) {
      written.push({ path: entry.plan.path, action: entry.plan.action as "create" | "overwrite" });
    }
    return written;
  });

/*
 * The writer above deliberately keeps the commit/rollback state explicit.
 * Do not replace it with a direct write loop: generation is a set operation,
 * and callers must never observe an earlier artifact left behind after a
 * later artifact fails.
 */
