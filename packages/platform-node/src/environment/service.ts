/**
 * `Environment`: the Effect service contract through which workflows observe
 * environment variables (PRD Phase 3 deliverable: "filesystem and environment
 * service contracts"; PRD Effect-managed dependency list names `Environment`
 * beside `FileSystem`). Workflows depend on this key only, so tests run them
 * against fake layers and production runs the Node layer from
 * `@klyro/platform-node/node/environment`.
 *
 * This package is the only place Node built-ins are allowed (PRD
 * "Responsibility Boundaries"); this module itself stays runtime-agnostic —
 * it declares shapes and errors, never imports Node.
 *
 * SECRETS DISCIPLINE: environment variables routinely carry credentials.
 * Errors carry only the variable NAME — never a value — and values must never
 * be logged or embedded in error messages (PRD: "do not expose environment
 * secrets in verbose logs").
 */
import { Context, Data, Effect } from "effect";

/**
 * A failed environment observation. Deliberately carries the variable NAME
 * only; attaching or rendering the value would leak credentials.
 */
export class EnvironmentOpError extends Data.TaggedError("EnvironmentOpError")<{
  readonly op: "get" | "has";
  readonly name: string;
  readonly cause: unknown;
}> {}

/**
 * The minimal read-only surface. Observation is total: missing variables
 * report `undefined` instead of failing, so absence is ordinary control flow,
 * while platform access failures fail with {@link EnvironmentOpError}.
 */
export interface EnvironmentOps {
  /** Read a variable's value; unset variables report `undefined`. */
  readonly get: (name: string) => Effect.Effect<string | undefined, EnvironmentOpError>;
  /** Report whether a variable exists at all (empty-string values count). */
  readonly has: (name: string) => Effect.Effect<boolean, EnvironmentOpError>;
}

/**
 * The service key consumed by application workflows. Provide it with the
 * Node layer in production or a scripted fake layer in tests.
 */
export class Environment extends Context.Service<Environment, EnvironmentOps>()(
  "klyro.platform-node.Environment",
) {}
