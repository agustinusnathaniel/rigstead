/**
 * Terminal presenters for typed failures (PRD "Terminal behavior"):
 * diagnostics go to stderr, carry the stable code plus any path/subject
 * context and the human message, and never include stack traces for expected
 * typed failures. Output is plain text — no ANSI styling is ever emitted by
 * this module, so piped and `NO_COLOR` environments receive identical bytes.
 */
import type { AppError } from "@klyro/platform-node/app/errors";

/** Optional locating context carried by a subset of the error union. */
function contextOf(error: AppError): string | undefined {
  if ("path" in error && typeof error.path === "string" && error.path.length > 0) {
    return error.path;
  }
  if ("conflicts" in error && Array.isArray(error.conflicts)) {
    const first = error.conflicts[0];
    if (typeof first === "object" && first !== null && "path" in first) {
      const path = first.path;
      if (typeof path === "string" && path.length > 0) return path;
    }
  }
  if ("subject" in error && typeof error.subject === "string" && error.subject.length > 0) {
    return error.subject;
  }
  return undefined;
}

/**
 * One stable diagnostic line: `<code> [<context>]: <message>`. Every
 * expected failure renders through here, so automated consumers can match
 * on the leading code.
 */
export function formatDiagnostic(error: AppError): string {
  const context = contextOf(error);
  return `${error.code}${context === undefined ? "" : ` [${context}]`}: ${error.message}`;
}

/** Machine-readable diagnostic record (`--json` output). */
export interface DiagnosticRecord {
  readonly code: string;
  readonly message: string;
  readonly path?: string;
}

export function toDiagnosticRecord(error: AppError): DiagnosticRecord {
  const context = contextOf(error);
  return context === undefined
    ? { code: error.code, message: error.message }
    : { code: error.code, message: error.message, path: context };
}
