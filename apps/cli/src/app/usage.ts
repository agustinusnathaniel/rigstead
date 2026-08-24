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
