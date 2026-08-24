/**
 * Node implementation of the `FileSystem` service contract — the only module
 * in this workspace where `node:fs/promises` is imported (PRD
 * "Responsibility Boundaries": platform packages own platform access).
 *
 * All operations are argument-array/path based; no shell construction, and
 * symlink observations use lstat semantics so unsafe links are visible to
 * path-safety checks instead of being followed.
 */
import { Effect, Layer } from "effect";
import { promises as nodeFs } from "node:fs";
import * as nodePath from "node:path";
import type { FileSystemOps, PathKind } from "#filesystem/service.ts";
import { FileSystem, FileSystemOpError } from "#filesystem/service.ts";

const errnoCode = (cause: unknown): string | undefined =>
  typeof cause === "object" && cause !== null && "code" in cause
    ? String((cause as { code: unknown }).code)
    : undefined;

const op = <A>(
  kind: FileSystemOpError["op"],
  path: string,
  run: () => Promise<A>,
): Effect.Effect<A, FileSystemOpError> =>
  Effect.tryPromise({
    try: run,
    catch: (cause) => new FileSystemOpError({ op: kind, path, cause }),
  });

/** Observe path kinds with lstat semantics; ENOENT maps to `"missing"`. */
const pathKind = (path: string): Effect.Effect<PathKind, FileSystemOpError> =>
  Effect.tryPromise({
    try: async (): Promise<PathKind> => {
      let stats;
      try {
        stats = await nodeFs.lstat(path);
      } catch (cause) {
        if (errnoCode(cause) === "ENOENT") return "missing";
        throw cause;
      }
      if (stats.isSymbolicLink()) return "symlink";
      if (stats.isDirectory()) return "directory";
      if (stats.isFile()) return "file";
      return "other";
    },
    catch: (cause) => new FileSystemOpError({ op: "inspect", path, cause }),
  });

/**
 * Layer providing {@link FileSystem} against the real Node filesystem.
 * Paths are used exactly as given; callers resolve them against a project
 * root first (see `@klyro/platform-node/filesystem/path-safety`).
 */
export const FileSystemLayer = Layer.succeed(FileSystem, {
  readTextFile: (path) => op("read", path, () => nodeFs.readFile(path, "utf8")),
  pathKind,
  ensureDirectory: (path) =>
    op("ensure-directory", path, async () => {
      await nodeFs.mkdir(path, { recursive: true });
    }),
  writeTextFile: (path, data) => op("write", path, () => nodeFs.writeFile(path, data, "utf8")),
  renamePath: (from, to) => op("rename", from, () => nodeFs.rename(from, to)),
  removePath: (path) => op("remove", path, () => nodeFs.unlink(path)),
  removeDirectory: (path) => op("remove-directory", path, () => nodeFs.rmdir(path)),
} satisfies FileSystemOps);

export const resolveNodePath = (...segments: Array<string>): string =>
  nodePath.resolve(...segments);
