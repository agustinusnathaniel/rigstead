/**
 * `CatalogEntry`: the unit of curated catalog data — one provider descriptor
 * plus the explicit bindings it contributes (PRD "Core Data Model").
 *
 * Entries are plain data decoded through the canonical `@klyro/core` schemas.
 * The {@link defineCatalogEntry} helper decodes strictly and throws at module
 * load, so a malformed curated catalog crashes loudly at import time instead
 * of surfacing as a user-runtime failure (Architecture Principle 15).
 */
import { Binding } from "@klyro/core/schema/binding";
import { decodeUnknownResult, formatIssueMessage } from "@klyro/core/schema/parse";
import { ProviderDescriptor } from "@klyro/core/schema/provider";
import { Schema } from "effect";

/** One curated provider: its descriptor envelope and its bindings. */
export const CatalogEntry = Schema.Struct({
  descriptor: ProviderDescriptor,
  bindings: Schema.optional(Schema.Array(Binding)),
});

export type CatalogEntry = typeof CatalogEntry.Type;

const decodeEntry = decodeUnknownResult(CatalogEntry);

/**
 * Decode a curated entry from plain data, failing fast with the full schema
 * issue message. Intended exclusively for module-load-time catalog authoring;
 * user-supplied input must go through the normal decoder paths instead.
 */
export function defineCatalogEntry(input: unknown): CatalogEntry {
  const result = decodeEntry(input);
  if (result._tag === "Failure") {
    throw new Error(`invalid curated catalog entry: ${formatIssueMessage(result.failure)}`);
  }
  return result.success;
}
