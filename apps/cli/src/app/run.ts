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
    // The error channel is fully typed (`AppError`); anything else is a
    // defect and deliberately escapes to main's unexpected-error handler.
    return { _tag: "Failed", error: cause as AppError };
  }
}
