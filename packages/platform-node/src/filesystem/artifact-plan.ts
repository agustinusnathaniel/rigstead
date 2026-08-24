/**
 * AD-021 artifact manifest: the read-only data source for `klyro plan`.
 *
 * For every planned artifact this reports the target path, the action the
 * safe writer would take (`create` | `overwrite` | `skip`), ownership of any
 * existing destination, and a unified diff of intended content versus the
 * current on-disk state (empty for `create`, and naturally empty for
 * byte-identical `skip`). NOTHING is ever written: every operation here is
 * an inspection (lstat/read), so planning a manifest twice on identical
 * inputs and disk state yields byte-identical output.
 *
 * The unified diff body itself is computed by the pure `unified-diff`
 * module; this module only pairs it with inspected filesystem state.
 */
import { Effect } from "effect";
import {
  artifactSetToTextArtifacts,
  inspectArtifacts,
  type InspectedArtifact,
  type TextArtifact,
} from "#filesystem/artifact-writer.ts";
import { unifiedDiff } from "#filesystem/unified-diff.ts";
import type { ArtifactSet } from "@klyro/core/schema/artifact-set";
import { PlanInspectionError, type UnsafeOutputPathError } from "#filesystem/errors.ts";
import { FileSystem, type FileSystemOpError } from "#filesystem/service.ts";

/** One inspected, fully-described planned artifact. */
export interface PlannedArtifactManifestEntry extends InspectedArtifact {
  /**
   * Unified diff of intended content versus current on-disk state. Empty
   * string for `create` (nothing to compare against) and for byte-identical
   * `skip`.
   */
  readonly diff: string;
}

/**
 * Everything that can fail while inspecting destinations for the manifest.
 * Raw `FileSystemOpError`s are normalized to {@link PlanInspectionError} at
 * this seam so the CLI's exit-code mapping stays total over preview failures.
 */
export type PlanManifestError = UnsafeOutputPathError | PlanInspectionError;

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Replace values in simple `NAME=value` and `NAME: value` assignments. */
const redactSecretAssignments = (content: string, secretNames: ReadonlySet<string>): string => {
  let redacted = content;
  for (const name of secretNames) {
    const assignment = new RegExp(
      `(^|\\n)([ \\t-]*${escapeRegExp(name)}[ \\t]*(?::|=)[ \\t]*)[^\\r\\n]*`,
      "g",
    );
    redacted = redacted.replace(
      assignment,
      (_match, lineStart: string, prefix: string) => `${lineStart}${prefix}[REDACTED]`,
    );
  }
  return redacted;
};

const withDiff = (
  entry: InspectedArtifact,
  secretNames: ReadonlySet<string>,
): PlannedArtifactManifestEntry => {
  const currentContent =
    entry.currentContent === null
      ? null
      : redactSecretAssignments(entry.currentContent, secretNames);
  return {
    ...entry,
    currentContent,
    diff:
      entry.action === "overwrite" && currentContent !== null
        ? unifiedDiff(entry.path, currentContent, entry.content)
        : "",
  };
};

export interface PlanManifestOptions {
  /** Secret environment names whose current on-disk values must be hidden. */
  readonly secretNames?: ReadonlyArray<string>;
}

/**
 * Inspect every destination under `root` WITHOUT writing and describe what
 * generation would change, in canonical artifact order.
 */
export const planArtifactManifest = (
  root: string,
  artifacts: Array<TextArtifact>,
  options: PlanManifestOptions = {},
): Effect.Effect<Array<PlannedArtifactManifestEntry>, PlanManifestError, FileSystem> =>
  Effect.map(inspectArtifacts(root, artifacts), (inspections) => {
    const secretNames = new Set(options.secretNames ?? []);
    return inspections.map((entry) => withDiff(entry, secretNames));
  }).pipe(
    // SEAM NORMALIZATION: inspection is read-only; its raw op failures become
    // the typed read-side failure before they can reach the CLI.
    Effect.catchTag("FileSystemOpError", (error: FileSystemOpError) =>
      Effect.fail(new PlanInspectionError({ path: error.path, cause: error.cause })),
    ),
  );

/**
 * Convenience wrapper over {@link planArtifactManifest} for a rendered
 * `ArtifactSet` (base64 byte content straight out of the renderer).
 */
export const planManifestForArtifactSet = (
  root: string,
  artifactSet: ArtifactSet,
  options: PlanManifestOptions = {},
): Effect.Effect<Array<PlannedArtifactManifestEntry>, PlanManifestError, FileSystem> =>
  planArtifactManifest(root, artifactSetToTextArtifacts(artifactSet.artifacts), options);
