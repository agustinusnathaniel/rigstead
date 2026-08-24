/**
 * The outermost Effect edge of the CLI (Selective Effect v4 Policy): every
 * command runs its workflow through {@link runAppEffect}, which supplies the
 * Node `FileSystem` layer and converts the typed error channel into an
 * ordinary result. Commands never touch Effect APIs beyond passing effects
 * here; typed failures are then presented and mapped to exit codes via
 * `exitCodeFor`.
 */
import { Effect } from "effect";
import type { FileSystem } from "@klyro/platform-node/filesystem/service";
import { FileSystemLayer } from "@klyro/platform-node/node/file-system";
import type { AppError } from "@klyro/platform-node/app/errors";

/** A completed workflow run. */
export interface Succeeded<A> {
  readonly _tag: "Succeeded";
  readonly value: A;
}

/** A workflow that failed with a member of the stable application taxonomy. */
export interface Failed {
  readonly _tag: "Failed";
  readonly error: AppError;
}

export type Outcome<A> = Succeeded<A> | Failed;

/**
 * Structural guard for genuine {@link AppError} members. Every taxonomy class
 * is a `Data.TaggedError` with a string `_tag` and a stable string `code`
 * (`KL-*-###`); a rejection lacking that shape cannot come from the typed
 * error channel and is treated as a defect.
 */
function isAppErrorShaped(cause: unknown): cause is AppError {
  if (typeof cause !== "object" || cause === null) {
    return false;
  }
  const candidate = cause as { _tag?: unknown; code?: unknown };
  return typeof candidate._tag === "string" && typeof candidate.code === "string";
}

/**
 * Run a workflow to a plain promise at this edge only. No other module in
 * the CLI calls `Effect.runPromise`.
 */
export async function runAppEffect<A>(
  effect: Effect.Effect<A, AppError, FileSystem>,
): Promise<Outcome<A>> {
  try {
    const value = await Effect.runPromise(Effect.provide(effect, FileSystemLayer));
    return { _tag: "Succeeded", value };
  } catch (cause) {
    // Only typed failures are captured into the Failure channel; anything
    // else is a defect that deliberately escapes unwrapped to main's
    // unexpected-error handler so internal bugs exit 1, not 0.
    if (isAppErrorShaped(cause)) {
      return { _tag: "Failed", error: cause };
    }
    throw cause;
  }
}
