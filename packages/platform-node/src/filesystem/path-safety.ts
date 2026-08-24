/**
 * Path safety for artifact destinations (PRD Safe Filesystem Behavior:
 * "prevent path traversal outside the selected project root", "avoid
 * following unsafe symlinks").
 *
 * Two layers of defense:
 * 1. Pure shape validation through the canonical `ArtifactPath` schema from
 *    `@klyro/core` — rejects absolute paths, backslashes, and any empty, dot,
 *    or dot-dot segment.
 * 2. Effectful containment against a real root: the resolved target must stay
 *    under the resolved root, and every intermediate segment is observed with
 *    lstat semantics so an existing symlink cannot silently redirect writes
 *    outside the project.
 */
import { Effect, Result } from "effect";
import { ArtifactPath } from "@klyro/core/schema/primitives";
import { decodeUnknownResult } from "@klyro/core/schema/parse";
import { UnsafeOutputPathError } from "#filesystem/errors.ts";
import { FileSystem, type FileSystemOpError } from "#filesystem/service.ts";

const decodeArtifactPath = decodeUnknownResult(ArtifactPath);

/**
 * Validate `relativePath` as a portable artifact path and resolve it against
 * `root`. Pure: no filesystem access; symlink containment is checked by
 * {@link ensureContainedPath} at write time.
 */
export function resolveWithinRoot(
  root: string,
  relativePath: string,
): Result.Result<string, UnsafeOutputPathError> {
  const decoded = decodeArtifactPath(relativePath);
  if (decoded._tag === "Failure") {
    return Result.fail(
      new UnsafeOutputPathError({
        path: relativePath,
        message: `"${relativePath}" is not a safe project-relative artifact path.`,
      }),
    );
  }
  const normalizedRoot = root.endsWith("/") ? root : `${root}/`;
  const resolved = `${normalizedRoot}${decoded.success}`;
  return Result.succeed(resolved);
}

/**
 * Verify that `relativePath` resolves inside `root` on disk and that no
 * existing intermediate path component is a symlink that could redirect the
 * write elsewhere. Missing intermediates are fine — they are created later.
 */
export const ensureContainedPath = (
  root: string,
  relativePath: string,
): Effect.Effect<void, UnsafeOutputPathError | FileSystemOpError, FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* Effect.service(FileSystem);
    // Shape validation first (absolute paths, traversal segments); the
    // resolved value itself is not needed — containment is checked by walking
    // the real path components below.
    const containment = resolveWithinRoot(root, relativePath);
    if (Result.isFailure(containment)) return yield* Effect.fail(containment.failure);

    // Walk every path component between the root and the target; a symlink
    // anywhere along the way could escape the project root.
    const segments = relativePath.split("/");
    let current = root;
    for (const [index, segment] of segments.entries()) {
      current = `${current}/${segment}`;
      const isLast = index === segments.length - 1;
      const kind = yield* fs.pathKind(current);
      if (kind === "symlink") {
        return yield* Effect.fail(
          new UnsafeOutputPathError({
            path: relativePath,
            message:
              `Path "${relativePath}" traverses symlink "${current}", which may point outside ` +
              "the project root.",
          }),
        );
      }
      if (!isLast) {
        if (kind === "missing") break;
        if (kind === "file" || kind === "other") {
          return yield* Effect.fail(
            new UnsafeOutputPathError({
              path: relativePath,
              message: `Path "${relativePath}" traverses "${current}", which is not a directory.`,
            }),
          );
        }
      } else if (kind !== "missing" && kind !== "file") {
        return yield* Effect.fail(
          new UnsafeOutputPathError({
            path: relativePath,
            message: `Destination "${current}" exists and is a ${kind}; a file cannot replace it.`,
          }),
        );
      }
    }
  });

/** Resolve a validated artifact path to its parent directory. */
export function parentDirectoryOf(root: string, relativePath: string): string {
  const resolved = resolveWithinRoot(root, relativePath);
  if (Result.isFailure(resolved)) {
    throw new Error(`internal: unresolved path passed to parentDirectoryOf: ${relativePath}`);
  }
  const index = resolved.success.lastIndexOf("/");
  return index <= root.length ? root : resolved.success.slice(0, index);
}
