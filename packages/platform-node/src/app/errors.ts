/**
 * Typed application errors and the stable exit-code taxonomy (PRD Phase 3:
 * "typed application errors"; exit-code categories from the PRD's terminal
 * behavior section). The CLI maps these to process exit codes in Phase 5 via
 * {@link exitCodeFor} — it must never string-match messages.
 *
 * Categories:
 * - exit 2: invalid command or schema input (`KL-CFG-*`)
 * - exit 3: unsupported or incompatible stack (`KL-RES-*`)
 * - exit 4: rendering or filesystem failure (`KL-FS-*`)
 */
import { Data } from "effect";
import type { ResolutionError } from "@klyro/core/resolve";
import type { ResolutionConflict } from "@klyro/core/schema/resolved-stack";
import { ConfigDecodeError, YamlParseError } from "../yaml/load-stack-spec.ts";
import {
  FileWriteError,
  OverwriteConflictError,
  UnsafeOutputPathError,
} from "../filesystem/errors.ts";
import { FileSystemOpError } from "../filesystem/service.ts";

// Re-exported so consumers can import the whole typed taxonomy from one
// module; the classes are defined next to the code that raises them.
export {
  ConfigDecodeError,
  YamlParseError,
  FileWriteError,
  OverwriteConflictError,
  UnsafeOutputPathError,
};

/** The specification file could not be read at all. */
export class ConfigReadError extends Data.TaggedError("ConfigReadError")<{
  readonly code: "KL-CFG-001";
  readonly path: string;
  readonly cause: unknown;
  readonly message: string;
}> {
  constructor(options: { readonly path: string; readonly cause: unknown }) {
    super({
      code: "KL-CFG-001",
      ...options,
      message: `Could not read configuration file "${options.path}".`,
    });
  }
}

/**
 * A core resolution diagnostic re-tagged for the application layer. The
 * original stable code (`KL-RES-###`) and identity are preserved.
 */
export class ResolutionFailedError extends Data.TaggedError("ResolutionFailedError")<{
  readonly code: ResolutionError["code"];
  readonly message: string;
  readonly path: string;
  readonly diagnostic: ResolutionError;
}> {
  constructor(diagnostic: ResolutionError) {
    super({
      code: diagnostic.code,
      message: diagnostic.message,
      path: diagnostic.path,
      diagnostic,
    });
  }
}

/**
 * The resolved stack carries unresolved conflicts (`KL-RES-004`): selected
 * providers whose bindings cannot attach to any selected provider. Validation
 * fails before any write (Architecture Principle 15 / AD-022).
 */
export class ResolutionConflictError extends Data.TaggedError("ResolutionConflictError")<{
  readonly code: "KL-RES-004";
  readonly conflicts: ReadonlyArray<ResolutionConflict>;
  readonly message: string;
}> {
  constructor(conflicts: ReadonlyArray<ResolutionConflict>) {
    const listed = conflicts.map((conflict) => conflict.message).join(" ");
    super({
      code: "KL-RES-004",
      conflicts,
      message: `Stack resolution produced ${conflicts.length} unresolved conflict(s): ${listed}`,
    });
  }
}

/** Every typed failure the validate workflow can produce. */
export type AppError =
  | ConfigReadError
  | YamlParseError
  | ConfigDecodeError
  | ResolutionFailedError
  | ResolutionConflictError
  | UnsafeOutputPathError
  | OverwriteConflictError
  | FileWriteError;

/** Map a low-level filesystem operation failure onto the app taxonomy. */
export const configReadErrorFrom = (error: FileSystemOpError): ConfigReadError =>
  new ConfigReadError({ path: error.path, cause: error.cause });

const EXIT_INVALID_INPUT = 2;
const EXIT_UNSUPPORTED_STACK = 3;
const EXIT_FILESYSTEM_FAILURE = 4;

/**
 * Stable mapping from a typed failure to the CLI exit-code category. Total
 * over the {@link AppError} union; unexpected defects are not mapped here.
 */
export function exitCodeFor(error: AppError): number {
  switch (error._tag) {
    case "ConfigReadError":
    case "YamlParseError":
    case "ConfigDecodeError":
      return EXIT_INVALID_INPUT;
    case "ResolutionFailedError":
    case "ResolutionConflictError":
      return EXIT_UNSUPPORTED_STACK;
    case "UnsafeOutputPathError":
    case "OverwriteConflictError":
    case "FileWriteError":
      return EXIT_FILESYSTEM_FAILURE;
  }
}
