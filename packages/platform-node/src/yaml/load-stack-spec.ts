/**
 * YAML loading at the platform boundary (ADR-0003): YAML text is parsed into
 * plain JavaScript values HERE and then decoded through the canonical
 * `@klyro/core` schemas. No YAML parser, AST type, or YAML-aware code path
 * ever enters core.
 *
 * Failures are typed and carry the source path for diagnostics:
 * - `FileSystemOpError` — the file could not be read (low-level),
 * - `YamlParseError` — the text is not a single well-formed YAML document,
 * - `ConfigDecodeError` — the plain value does not satisfy `StackSpec`
 *   (unknown fields, bad identifiers, wrong version, ...), with the schema
 *   issue message preserving field paths.
 */
import { Data, Effect, Result } from "effect";
import { parse as parseYamlText } from "yaml";
import { StackSpec } from "@klyro/core/schema/stack-spec";
import { decodeUnknownResult, formatIssueMessage } from "@klyro/core/schema/parse";
import { FileSystem, type FileSystemOpError } from "#filesystem/service.ts";

/** The YAML text is not a single well-formed YAML document. */
export class YamlParseError extends Data.TaggedError("YamlParseError")<{
  readonly code: "KL-CFG-002";
  readonly path: string;
  readonly message: string;
  readonly cause: unknown;
}> {
  constructor(options: { readonly path: string; readonly cause: unknown }) {
    super({
      code: "KL-CFG-002",
      ...options,
      message:
        `"${options.path}" is not a single valid YAML document: ` + `${describe(options.cause)}`,
    });
  }
}

/**
 * The parsed value does not satisfy the canonical `StackSpec` schema; the
 * message preserves field paths (Effect Schema Policy rule 5).
 */
export class ConfigDecodeError extends Data.TaggedError("ConfigDecodeError")<{
  readonly code: "KL-CFG-003";
  readonly path: string;
  readonly message: string;
}> {
  constructor(options: { readonly path: string; readonly issueMessage: string }) {
    super({
      code: "KL-CFG-003",
      path: options.path,
      message: `"${options.path}" is not a valid klyro specification: ${options.issueMessage}`,
    });
  }
}

const describe = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

const decodeStackSpec = decodeUnknownResult(StackSpec);

/**
 * Parse YAML text into a plain value. A document that parses to `null`
 * (e.g. an empty file) fails loudly rather than decoding as an empty spec.
 */
export const parseStackSpecValue = (
  text: string,
  sourcePath: string,
): Result.Result<StackSpec, YamlParseError | ConfigDecodeError> => {
  let value: unknown;
  try {
    value = parseYamlText(text);
  } catch (cause) {
    return Result.fail(new YamlParseError({ path: sourcePath, cause }));
  }
  if (value === null || value === undefined) {
    return Result.fail(
      new ConfigDecodeError({
        path: sourcePath,
        issueMessage: "document is empty",
      }),
    );
  }
  const decoded = decodeStackSpec(value);
  if (decoded._tag === "Failure") {
    return Result.fail(
      new ConfigDecodeError({
        path: sourcePath,
        issueMessage: formatIssueMessage(decoded.failure),
      }),
    );
  }
  return Result.succeed(decoded.success);
};

/** Everything that can fail while reading the spec file from disk. */
export type LoadSpecError = FileSystemOpError;

/** A decoded specification together with its exact validated UTF-8 source text. */
export interface LoadedStackSpec {
  readonly spec: StackSpec;
  readonly sourceText: string;
}

/** Read and decode once so generation can preserve the validated source file. */
export const loadStackSpecDocument = (
  configPath: string,
): Effect.Effect<
  LoadedStackSpec,
  FileSystemOpError | YamlParseError | ConfigDecodeError,
  FileSystem
> =>
  Effect.gen(function* () {
    const fs = yield* Effect.service(FileSystem);
    const sourceText = yield* fs.readTextFile(configPath);
    const parsed = parseStackSpecValue(sourceText, configPath);
    if (Result.isFailure(parsed)) return yield* Effect.fail(parsed.failure);
    return { spec: parsed.success, sourceText };
  });

/**
 * Load and decode a `StackSpec` from a YAML file. This is the only sanctioned
 * entry point for user-authored specifications: identical text always yields
 * an identical decoded value regardless of platform.
 */
export const loadStackSpec = (
  configPath: string,
): Effect.Effect<StackSpec, FileSystemOpError | YamlParseError | ConfigDecodeError, FileSystem> =>
  Effect.map(loadStackSpecDocument(configPath), (document) => document.spec);
