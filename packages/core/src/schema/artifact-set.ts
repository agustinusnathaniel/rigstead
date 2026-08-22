/**
 * `ArtifactSet`: an ordered collection of paths and byte content to be
 * previewed or written.
 *
 * Rendering must complete before mutation begins so failures never leave a
 * half-generated project. Byte content is carried as base64 so the set is
 * JSON-serializable without platform dependencies.
 */
import { Schema } from "effect";
import { ArtifactPath } from "#schema/primitives.ts";

/** Base64-encoded byte content. */
export const Base64Content = Schema.String.pipe(
  Schema.check(Schema.isBase64()),
  Schema.brand("Base64Content"),
);

/** A single artifact: its target path and byte content. */
export const Artifact = Schema.Struct({
  path: ArtifactPath,
  content: Base64Content,
});

/** The ordered artifact collection. Array order is canonical (Principle 10). */
export const ArtifactSet = Schema.Struct({
  artifacts: Schema.Array(Artifact),
});

export type Base64Content = typeof Base64Content.Type;
export type Artifact = typeof Artifact.Type;
export type ArtifactSet = typeof ArtifactSet.Type;
