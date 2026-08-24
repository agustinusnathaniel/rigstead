/**
 * Usage errors: invalid command-line input (missing positional arguments,
 * malformed flag values). These map to exit-code category 2 ("invalid
 * command or schema input") and are distinguished from unexpected defects.
 */
export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UsageError";
  }
}

/** Require a non-empty positional argument, failing with usage guidance. */
export function requirePositional(value: string | undefined, what: string): string {
  const trimmed = value?.trim();
  if (trimmed === undefined || trimmed.length === 0) {
    throw new UsageError(`Missing required argument: ${what}.`);
  }
  return trimmed;
}

/**
 * Resolve the file-based command input accepted either as the historical
 * positional argument or the documented `--config` alias. Supplying both is
 * allowed only when they name the same path; silently choosing one would make
 * automation especially easy to misconfigure.
 */
export function resolveConfigPath(
  positional: unknown,
  config: unknown,
  what = "the specification file path",
): string {
  const positionalPath = typeof positional === "string" ? positional.trim() : undefined;
  const configPath = typeof config === "string" ? config.trim() : undefined;
  if (
    positionalPath !== undefined &&
    positionalPath.length > 0 &&
    configPath !== undefined &&
    configPath.length > 0 &&
    positionalPath !== configPath
  ) {
    throw new UsageError(
      `The positional specification path and --config disagree; provide only one or use the same path.`,
    );
  }
  return requirePositional(configPath ?? positionalPath, what);
}
