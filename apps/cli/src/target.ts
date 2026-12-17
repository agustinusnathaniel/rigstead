import type { Effect } from "effect";
import { UserError, type Cancelled } from "#errors.ts";
import type { Project } from "#project.ts";
import type { Terminal } from "#terminal.ts";

type Step<Value> = Effect.Effect<Value, UserError | Cancelled, Terminal>;

/** A place a setup can run. */
export interface TargetAdapter {
  readonly up: (project: Project) => Step<void>;
  readonly isRunning: (project: Project) => Step<boolean>;
  /** Opens the agent's own setup wizard. */
  readonly setUpAgent: (project: Project) => Step<void>;
  /** Runs the agent's own backup, if it has one. */
  readonly backUp: (project: Project) => Step<void>;
  readonly down: (project: Project) => Step<void>;
  readonly status: (project: Project) => Step<string>;
  readonly logs: (project: Project, follow: boolean) => Step<void>;
}
