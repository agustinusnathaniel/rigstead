/**
 * Node implementation of the `Environment` service contract over
 * `process.env` — the only module in this workspace where the process
 * environment is read directly (PRD "Responsibility Boundaries": platform
 * packages own platform access).
 *
 * SECRETS DISCIPLINE: variable values are credentials. Values travel only
 * through the success channel of `get`; failures carry the variable NAME and
 * nothing here logs a value or renders one into an error message (PRD:
 * "do not expose environment secrets in verbose logs").
 */
import { Effect, Layer } from "effect";
import type { EnvironmentOps } from "../environment/service.ts";
import { Environment, EnvironmentOpError } from "../environment/service.ts";

const op = <A>(
  kind: EnvironmentOpError["op"],
  name: string,
  run: () => A,
): Effect.Effect<A, EnvironmentOpError> =>
  Effect.try({
    try: run,
    catch: (cause) => new EnvironmentOpError({ op: kind, name, cause }),
  });

/**
 * Layer providing {@link Environment} against the real process environment.
 * Reads are synchronous, so no promise boundary is introduced (the FileSystem
 * layer's `tryPromise` edge exists only because filesystem I/O is async).
 */
export const EnvironmentLayer = Layer.succeed(Environment, {
  get: (name) => op("get", name, () => process.env[name]),
  has: (name) => op("has", name, () => process.env[name] !== undefined),
} satisfies EnvironmentOps);
