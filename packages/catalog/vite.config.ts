/**
 * Package-local Vite+ configuration (PRD "Configuration": allowed for
 * "a package with multiple entry points").
 *
 * Pack entries are never restated here: they are derived from this package's
 * `exports` map by scripts/pack-entries.ts, so the exports map stays the sole
 * API contract and pack inputs cannot drift from it (ADR-0006).
 *
 * Build defaults follow the PRD package-build expectations: ESM, declarations,
 * source maps, unminified, dependencies external, output in dist/.
 */
import { defineConfig } from "vite-plus";
import { packEntriesFromExports } from "../../scripts/pack-entries.ts";

export default defineConfig({
  pack: {
    entry: await packEntriesFromExports(import.meta.dirname),
    // tsdown defaults fixedExtension to `platform === "node"`, which pins ESM
    // output to .mjs/.d.mts; these packages are "type": "module", so disable
    // it to emit plain .js/.d.ts matching the derived publish-time exports.
    fixedExtension: false,
    dts: true,
    sourcemap: true,
  },
});
