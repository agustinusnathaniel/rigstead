/**
 * Release-manifest consistency gate (ADR-0006).
 *
 * Validates, for every workspace package:
 * 1. one shared release version across all @klyro/* packages and the CLI
 *    (single-source by agreement, enforced here so it cannot drift);
 * 2. libraries carry `sideEffects: false`, `files: ["dist"]`, engine
 *    requirements, and a `publishConfig.exports` that is byte-identical to
 *    `publishExportsFromExports(exports)` — the anti-drift guarantee that
 *    development (src-facing) and publish (dist-facing) export maps are two
 *    views of ONE declaration;
 * 3. the CLI's `bin` target follows the packed-output layout;
 * 4. pack entry derivation still succeeds for every package, catching
 *    manifest/source mismatches without running a build.
 *
 * Exits nonzero on any violation; wired as the cached `check-pack-manifests`
 * Vite+ task alongside the golden-drift gate on the build path.
 */
import { readFile } from "node:fs/promises";
import nodePath from "node:path";
import {
  packEntriesFromExports,
  packEntryFromBin,
  publishExportsFromExports,
} from "./pack-entries.ts";

const WORKSPACE_DIRS = [
  "apps/cli",
  "packages/core",
  "packages/catalog",
  "packages/renderer-compose",
  "packages/platform-node",
];

interface Manifest {
  readonly name: string;
  readonly version?: string | undefined;
  readonly private?: boolean | undefined;
  readonly sideEffects?: boolean | undefined;
  readonly files?: Array<string> | undefined;
  readonly engines?: Record<string, string> | undefined;
  readonly bin?: Record<string, string> | undefined;
  readonly exports?: Record<string, unknown> | undefined;
  readonly publishConfig?: Record<string, unknown> | undefined;
}

const problems: Array<string> = [];
const manifests = new Map<string, Manifest>();

for (const dir of WORKSPACE_DIRS) {
  const manifestPath = nodePath.join(dir, "package.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  manifests.set(dir, manifest);

  if (manifest.private !== true) {
    problems.push(
      `${manifest.name}: must stay "private": true until the documented release procedure flips it deliberately.`,
    );
  }
}

// 1. Single shared release version.
const versions = new Set([...manifests.values()].map((m) => m.version));
if (versions.size !== 1) {
  problems.push(
    `Workspace package versions differ (${[...versions].join(", ")}); all @klyro/* packages and the CLI ` +
      "must share one release version.",
  );
}

for (const [dir, manifest] of manifests) {
  const label = manifest.name;

  if (manifest.files === undefined || !manifest.files.includes("dist")) {
    problems.push(`${label}: "files" must include "dist" so tarballs ship packed output.`);
  }
  if (manifest.publishConfig?.access !== "public") {
    problems.push(`${label}: publishConfig.access must be "public" for npm distribution.`);
  }
  if (manifest.engines?.node !== ">=24.16.x") {
    problems.push(`${label}: engines.node must pin the frozen runtime floor (">=24.16.x").`);
  }

  // 2. Library-specific checks (the CLI has no source subpath exports).
  const hasSourceSubpaths =
    manifest.exports !== undefined &&
    Object.entries(manifest.exports).some(
      ([key, value]) => key !== "./package.json" && typeof value === "string",
    );

  if (hasSourceSubpaths) {
    if (manifest.sideEffects !== false) {
      problems.push(`${label}: pure ESM library must declare "sideEffects": false.`);
    }
    const expected = publishExportsFromExports(manifest.exports ?? {});
    const actual = manifest.publishConfig?.exports;
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      problems.push(
        `${label}: publishConfig.exports has drifted from publishExportsFromExports(exports). ` +
          "Regenerate it with scripts/pack-entries.ts (see ADR-0006).",
      );
    }
  }

  // 3. CLI bin layout.
  if (dir === "apps/cli") {
    const bins = manifest.bin ?? {};
    for (const [binName, target] of Object.entries(bins)) {
      if (!target.startsWith("./dist/") || !target.endsWith(".js")) {
        problems.push(
          `${label}: bin["${binName}"] = "${target}" must point at the packed "./dist/<name>.js".`,
        );
      }
    }
    if (Object.keys(bins).length !== 1) {
      problems.push(`${label}: expected exactly one bin entry.`);
    }
  }

  // 4. Pack derivation still resolves (catches manifest/source mismatches
  //    without running a build).
  try {
    if (dir === "apps/cli") {
      await packEntryFromBin(nodePath.resolve(dir));
    } else {
      await packEntriesFromExports(nodePath.resolve(dir));
    }
  } catch (error) {
    problems.push(
      `${label}: pack entry derivation failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

if (problems.length > 0) {
  console.error("check-pack-manifests found problems:");
  for (const problem of problems) console.error(` - ${problem}`);
  process.exitCode = 1;
} else {
  console.log(`check-pack-manifests: ${WORKSPACE_DIRS.length} package manifests consistent.`);
}
