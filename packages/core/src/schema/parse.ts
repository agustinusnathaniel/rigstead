/**
 * Strict decoding helpers shared by every canonical schema.
 *
 * Policy (Effect Schema Policy rules 1, 4, 5):
 * - all external input is decoded from `unknown`,
 * - unknown or misspelled fields are rejected (`onExcessProperty: "error"`),
 * - diagnostics preserve field paths (`errors: "all"` + issue formatting).
 */
import { Result, Schema, SchemaIssue, SchemaParser } from "effect";
import type { SchemaAST } from "effect";

/** Parse options applied to every decode/encode in the canonical layer. */
export const strictParseOptions: SchemaAST.ParseOptions = {
  errors: "all",
  onExcessProperty: "error",
};

/** Decode untrusted input against a schema, rejecting excess properties. */
export function decodeUnknownResult<S extends Schema.ConstraintDecoder<unknown>>(
  schema: S,
): (input: unknown) => Result.Result<S["Type"], SchemaIssue.Issue> {
  return SchemaParser.decodeUnknownResult(schema, strictParseOptions);
}

/** Encode a decoded value back to its portable representation. */
export function encodeResult<S extends Schema.ConstraintEncoder<unknown>>(
  schema: S,
): (input: S["Type"]) => Result.Result<S["Encoded"], SchemaIssue.Issue> {
  return SchemaParser.encodeResult(schema, strictParseOptions);
}

/** Render a schema issue as a human-readable message that keeps field paths. */
const formatIssue = SchemaIssue.makeFormatterDefault();

export function formatIssueMessage(issue: SchemaIssue.Issue): string {
  return formatIssue(issue);
}
