/**
 * Single mechanism keeping `vp pack` entry points in lockstep with package
 * manifests (ADR-0006).
 *
 * ADR-0001 bans barrel modules: a package has no `src/index.ts`, so tsdown's
 * default single-entry discovery cannot work. Instead of restating module
 * lists inside build configuration — where they would silently drift from the
 * exports maps that ADR-0001 declares to BE the API contract — every pack
 * input is DERIVED here from `package.json`:
 *
 * - libraries: one entry per non-metadata `exports` subpath;
 * - the CLI:   one entry derived from the `bin` target.
 *
 * Consequence: adding a public module means touching exactly one place (the
 * exports map) and the packer follows automatically; deleting a source file
 * that an export still references fails loudly instead of packing stale code.
 *
 * This module is imported by per-package `vite.config.ts` files and by
 * `scripts/check-pack-manifests.ts`, which re-verifies the committed
 * `publishConfig.exports` against `publishExportsFromExports` so the
 * source-facing and publish-facing maps cannot diverge either.
 */
import { access, readFile } from "node:fs/promises";
import nodePath from "node:path";

/** Metadata-only export subpath that maps to no buildable module. */
const METADATA_EXPORT_KEYS = new Set(["./package.json"]);

interface PackageManifest {
  readonly name?: string | undefined;
  readonly version?: string | undefined;
  readonly bin?: Record<string, string> | undefined;
  readonly exports?: Record<string, unknown> | undefined;
  readonly publishConfig?: Record<string, unknown> | undefined;
}

async function readManifest(packageDir: string): Promise<PackageManifest> {
  const manifestPath = nodePath.join(packageDir, "package.json");
  return JSON.parse(await readFile(manifestPath, "utf8")) as PackageManifest;
}

/** Ensure `relativePath` (relative to `packageDir`) exists on disk. */
async function assertSourceExists(
  packageDir: string,
  packageName: string,
  relativePath: string,
): Promise<void> {
  try {
    await access(nodePath.join(packageDir, relativePath));
  } catch {
    throw new Error(
      `${packageName}: manifest references "${relativePath}" but the file does not exist. ` +
        "Update the package.json manifest to match the sources.",
    );
  }
}

/**
 * Build a tsdown object-form entry map from a package's `exports` map.
 *
 * `"./schema/parse": "./src/schema/parse.ts"` becomes
 * `{ "schema/parse": "src/schema/parse.ts" }`-style entries whose keys
 * are output names under `dist/`, mirroring the public subpath layout.
 *
 * Wildcard subpaths (`"./*"`) are rejected outright: ADR-0001 forbids them,
 * and an unbounded pack surface would silently reintroduce barrel semantics.
 *
 * @param packageDir Absolute path to the package directory (its
 * `vite.config.ts` passes `import.meta.dirname`).
 */
export async function packEntriesFromExports(packageDir: string): Promise<Record<string, string>> {
  const manifest = await readManifest(packageDir);
  const packageName = manifest.name ?? packageDir;
  const exportsMap = manifest.exports;
  if (exportsMap === undefined || Object.keys(exportsMap).length === 0) {
    throw new Error(
      `${packageName}: no exports map found; libraries must declare explicit subpath exports (ADR-0001).`,
    );
  }

  const entries: Record<string, string> = {};
  for (const [subpath, target] of Object.entries(exportsMap)) {
    if (METADATA_EXPORT_KEYS.has(subpath)) continue;
    if (typeof target !== "string") {
      throw new Error(
        `${packageName}: exports["${subpath}"] must be a plain source string for pack entry derivation; ` +
          "conditional objects belong only in publishConfig.exports.",
      );
    }
    if (subpath.includes("*") || target.includes("*")) {
      throw new Error(
        `${packageName}: wildcard export "${subpath}" is forbidden by ADR-0001; declare explicit subpaths.`,
      );
    }
    if (!target.startsWith("./src/")) {
      throw new Error(
        `${packageName}: exports["${subpath}"] = "${target}" does not point into ./src/; ` +
          "development exports must reference TypeScript sources directly.",
      );
    }
    const sourceFile = target.slice(2); // strip leading "./"
    await assertSourceExists(packageDir, packageName, sourceFile);
    entries[subpath.slice(2)] = sourceFile;
  }

  if (Object.keys(entries).length === 0) {
    throw new Error(`${packageName}: exports map carries no buildable subpaths.`);
  }
  return entries;
}

/**
 * Derive the CLI pack entry from the `bin` field.
 *
 * The shipped executable is `dist/<name>.js`; its build-time input is the
 * parallel `src/<name>.ts` source. Keeping the derivation mechanical means
 * retargeting `bin` automatically retargets the packer.
 */
export async function packEntryFromBin(packageDir: string): Promise<Record<string, string>> {
  const manifest = await readManifest(packageDir);
  const packageName = manifest.name ?? packageDir;
  const bins = manifest.bin;
  if (bins === undefined || Object.keys(bins).length !== 1) {
    throw new Error(`${packageName}: expected exactly one bin entry for CLI pack derivation.`);
  }

  const entries: Record<string, string> = {};
  for (const [binName, target] of Object.entries(bins)) {
    if (!target.startsWith("./dist/") || !target.endsWith(".js")) {
      throw new Error(
        `${packageName}: bin["${binName}"] = "${target}" must point at "./dist/<name>.js".`,
      );
    }
    const outputName = nodePath.basename(target, ".js");
    const sourceFile = `src/${outputName}.ts`;
    await assertSourceExists(packageDir, packageName, sourceFile);
    entries[outputName] = sourceFile;
  }
  return entries;
}

/** One published condition block for a built ESM subpath. */
export interface PublishTarget {
  readonly types: string;
  readonly default: string;
}

/**
 * Deterministically derive the publish-time exports map (for
 * `publishConfig.exports`) from the committed development exports map.
 *
 * Development maps point at `./src/*.ts` so the workspace runs straight from
 * source with Node type stripping; consumers of a packed tarball need built
 * `./dist/*` outputs with declaration targets. Both views are generated from
 * this single function, and `check-pack-manifests` verifies the committed
 * `publishConfig.exports` matches byte-for-byte, so the two maps cannot drift.
 *
 * Metadata passthroughs (e.g. `"./package.json"`) are preserved verbatim.
 */
export function publishExportsFromExports(
  exportsMap: Record<string, unknown>,
): Record<string, string | PublishTarget> {
  const publishExports: Record<string, string | PublishTarget> = {};
  for (const [subpath, target] of Object.entries(exportsMap)) {
    if (typeof target !== "string") {
      // Already-conditional or non-string entries pass through untouched:
      // this function is defined over development-style source strings.
      publishExports[subpath] = target as PublishTarget;
      continue;
    }
    if (METADATA_EXPORT_KEYS.has(subpath)) {
      publishExports[subpath] = target;
      continue;
    }
    if (!target.startsWith("./src/") || !target.endsWith(".ts")) {
      throw new Error(
        `Cannot derive publish target from non-source export "${subpath}": ${target}`,
      );
    }
    const outName = target
      .replace(/^\.\//, "")
      .replace(/^src\//, "dist/")
      .replace(/\.ts$/, "");
    publishExports[subpath] = {
      types: `./${outName}.d.ts`,
      default: `./${outName}.js`,
    };
  }
  return publishExports;
}
