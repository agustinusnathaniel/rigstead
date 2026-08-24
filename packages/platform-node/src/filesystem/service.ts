/**
 * `FileSystem`: the Effect service contract through which every workflow
 * touches the platform (PRD Phase 3: "filesystem and environment service
 * contracts"). Workflows depend on this key only, so tests run them against
 * fake layers and production runs the Node layer from
 * `@klyro/platform-node/node/file-system`.
 *
 * This package is the only place Node built-ins are allowed (PRD
 * "Responsibility Boundaries"); this module itself stays runtime-agnostic —
 * it declares shapes and errors, never imports Node.
 */
import { Context, Data, Effect } from "effect";

/** Kind of an on-disk path as observed without following symlinks. */
export type PathKind = "missing" | "file" | "directory" | "symlink" | "other";

/** Which low-level operation failed; carries the OS cause unredacted-free. */
export class FileSystemOpError extends Data.TaggedError("FileSystemOpError")<{
  readonly op:
    | "read"
    | "inspect"
    | "ensure-directory"
    | "write"
    | "rename"
    | "remove"
    | "remove-directory";
  readonly path: string;
  readonly cause: unknown;
}> {}

/**
 * The minimal total surface the application shell and artifact writer need.
 * Every method is effectful and typed; nothing throws across the boundary.
 */
export interface FileSystemOps {
  /** Read a file as UTF-8 text. Fails for missing or unreadable paths. */
  readonly readTextFile: (path: string) => Effect.Effect<string, FileSystemOpError>;
  /**
   * Observe a path's kind via lstat semantics (symlinks are reported as
   * `"symlink"`, never followed). Missing paths report `"missing"` instead of
   * failing; other OS failures still fail with {@link FileSystemOpError}.
   */
  readonly pathKind: (path: string) => Effect.Effect<PathKind, FileSystemOpError>;
  /** Create a directory and any missing parents (`mkdir -p` semantics). */
  readonly ensureDirectory: (path: string) => Effect.Effect<void, FileSystemOpError>;
  /** Write text to a file, replacing any existing content. */
  readonly writeTextFile: (path: string, data: string) => Effect.Effect<void, FileSystemOpError>;
  /** Atomically move a path onto another path within the same filesystem. */
  readonly renamePath: (from: string, to: string) => Effect.Effect<void, FileSystemOpError>;
  /** Remove a file (not recursively); fails when the path cannot be removed. */
  readonly removePath: (path: string) => Effect.Effect<void, FileSystemOpError>;
  /** Remove an empty directory; fails when the path cannot be removed. */
  readonly removeDirectory: (path: string) => Effect.Effect<void, FileSystemOpError>;
}

/**
 * The service key consumed by application workflows. Provide it with the
 * Node layer in production or a scripted fake layer in tests.
 */
export class FileSystem extends Context.Service<FileSystem, FileSystemOps>()(
  "klyro.platform-node.FileSystem",
) {}
