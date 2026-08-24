/**
 * Typed filesystem failures surfaced by the safe artifact writer
 * (PRD "Representative typed errors": UnsafeOutputPathError,
 * OverwriteConflictError, FileWriteError). Each carries a stable `KL-FS-###`
 * code so the CLI can map them to exit codes in Phase 5 without string
 * matching.
 */
import { Data } from "effect";

/**
 * An artifact target escapes the project root (absolute path, traversal, or a
 * symlink hop that would leave the root).
 */
export class UnsafeOutputPathError extends Data.TaggedError("UnsafeOutputPathError")<{
  readonly code: "KL-FS-001";
  readonly path: string;
  readonly message: string;
}> {
  constructor(options: { readonly path: string; readonly message: string }) {
    super({ code: "KL-FS-001", ...options });
  }
}

/** One existing destination that the selected overwrite policy forbids. */
export interface OverwriteConflict {
  readonly path: string;
  /** Whether Klyro manages (generated) the existing file. */
  readonly owned: boolean;
}

/**
 * The write policy refused at least one overwrite; reported before any byte
 * is written (PRD Safe Filesystem Behavior: conflicts detected first).
 */
export class OverwriteConflictError extends Data.TaggedError("OverwriteConflictError")<{
  readonly code: "KL-FS-002";
  readonly conflicts: Array<OverwriteConflict>;
  readonly message: string;
}> {
  constructor(options: { readonly conflicts: Array<OverwriteConflict> }) {
    const listed = options.conflicts.map((conflict) => conflict.path).join(", ");
    super({
      code: "KL-FS-002",
      ...options,
      message:
        `Refusing to overwrite ${options.conflicts.length} file(s) under the current ` +
        `overwrite policy: ${listed}.`,
    });
  }
}

/**
 * A low-level write/rename/cleanup step failed mid-application. `detail`
 * optionally carries the failing operation for normalization seams (see
 * `fileWriteErrorFrom` in app/errors) without changing the error identity.
 */
export class FileWriteError extends Data.TaggedError("FileWriteError")<{
  readonly code: "KL-FS-003";
  readonly path: string;
  readonly message: string;
  readonly cause: unknown;
}> {
  constructor(options: {
    readonly path: string;
    readonly cause: unknown;
    readonly detail?: string;
  }) {
    super({
      code: "KL-FS-003",
      path: options.path,
      cause: options.cause,
      message:
        `Failed to write "${options.path}"` +
        (options.detail === undefined ? "." : ` (${options.detail}).`),
    });
  }
}

/**
 * Reading on-disk state for a PREVIEW failed (`KL-FS-004`): the AD-021 plan
 * manifest and pre-write inspections only ever look at the tree, so their
 * raw `FileSystemOpError`s are normalized to this read-side failure instead
 * of surfacing as low-level op errors. Exit-code category 4.
 */
export class PlanInspectionError extends Data.TaggedError("PlanInspectionError")<{
  readonly code: "KL-FS-004";
  readonly path: string;
  readonly message: string;
  readonly cause: unknown;
}> {
  constructor(options: { readonly path: string; readonly cause: unknown }) {
    super({
      code: "KL-FS-004",
      path: options.path,
      cause: options.cause,
      message: `Could not inspect "${options.path}" to compare planned output with current files.`,
    });
  }
}
