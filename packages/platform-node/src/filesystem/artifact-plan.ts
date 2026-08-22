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

const withDiff = (entry: InspectedArtifact): PlannedArtifactManifestEntry => ({
  ...entry,
  diff:
    entry.action === "overwrite" && entry.currentContent !== null
      ? unifiedDiff(entry.path, entry.currentContent, entry.content)
      : "",
});

/**
 * Inspect every destination under `root` WITHOUT writing and describe what
 * generation would change, in canonical artifact order.
 */
export const planArtifactManifest = (
  root: string,
  artifacts: Array<TextArtifact>,
): Effect.Effect<Array<PlannedArtifactManifestEntry>, PlanManifestError, FileSystem> =>
  Effect.map(inspectArtifacts(root, artifacts), (inspections) => inspections.map(withDiff)).pipe(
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
): Effect.Effect<Array<PlannedArtifactManifestEntry>, PlanManifestError, FileSystem> =>
  planArtifactManifest(root, artifactSetToTextArtifacts(artifactSet.artifacts));
