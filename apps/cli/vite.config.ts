/**
 * Package-local Vite+ configuration (PRD "Configuration": allowed for
 * "Node CLI packaging").
 *
 * The pack entry is derived from the `bin` field by
 * scripts/pack-entries.ts (`bin.klyro -> dist/main.js` implies the build
 * input `src/main.ts`), so retargeting the executable automatically
 * retargets the packer (ADR-0006).
 *
 * The bundled entry preserves the shebang in src/main.ts. The npm runtime
 * dependencies (Citty, Clack, Effect, yaml) stay external per the PRD
 * externalization default; the @klyro/* workspace packages are compiled INTO
 * dist (they sit in devDependencies, which tsdown bundles), making the
 * published klyro package a single self-contained distributable that works
 * through npm, npx, and pnpm dlx without publishing sibling packages first.
 * No standalone executable mode is used (AD-019). Declarations are not
 * generated: the CLI is executed, never imported.
 */
import { defineConfig } from "vite-plus";
import { packEntryFromBin } from "../../scripts/pack-entries.ts";

export default defineConfig({
  pack: {
    entry: await packEntryFromBin(import.meta.dirname),
    // See packages/*/vite.config.ts; keeps bin target extension (.js) valid.
    fixedExtension: false,
    sourcemap: true,
  },
});
