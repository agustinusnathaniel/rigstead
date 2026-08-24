---
title: Pack entries derive mechanically from package manifests
status: Accepted
date: 2026-08-22
authors: Agustinus Nathaniel (maintainer)
tags:
  - packaging
  - public-api
  - release-safety
supersedes: ""
superseded_by: ""
---

# ADR-0006: Pack entries derive mechanically from package manifests

## Status

**Accepted**

## Context

Phase 6 requires every publishable package to build through `vp pack`
(tsdown). tsdown's default entry discovery expects `src/index.ts`, but
ADR-0001 bans barrel modules, so a plain `vp pack` fails with "No input
files" (the Phase 5 headline defect).

Restating the module list inside build configuration would create two
hand-maintained declarations of the same fact: the `exports` map — which
ADR-0001 defines as THE API contract — and the packer's entry list. They
would drift silently: a module added to one but not the other either ships
unbuilt or packs dead code. The same duplication exists in a second form:
development exports point at `./src/*.ts` sources (so the workspace runs
straight from source with Node type stripping), while packed tarballs need
`./dist/*` exports with declaration targets.

The CLI adds a third instance: its executable entry (`bin`) must match the
bundled output path.

Additionally, the distributed CLI must work as a single npm package via
npm, `npx`, and `pnpm dlx`. pnpm resolves dependencies-of-tarball strictly
through the registry, so a CLI that declares sibling workspace packages as
runtime dependencies cannot be consumer-tested or installed until all of
them are published — coordinated multi-package releases for no product
benefit in v0.1.

## Decision

1. **Manifests are the single source of truth; pack inputs are derived.**
   `scripts/pack-entries.ts` is the only place that turns manifest data into
   pack configuration:
   - libraries: `packEntriesFromExports(dir)` maps each non-metadata,
     non-wildcard `exports` subpath to a tsdown object-form entry whose
     output layout mirrors the public subpaths;
   - the CLI: `packEntryFromBin(dir)` derives the bundled entry from the
     `bin` target (`./dist/main.js` implies building `src/main.ts`).
     Per-package `vite.config.ts` files contain no module lists — only this
     derivation plus format-level options. Adding a public module means
     editing exactly the exports map; the packer follows automatically.
2. **One function generates the publish-time export map.**
   `publishExportsFromExports(exports)` deterministically rewrites each
   `"./x": "./src/x.ts"` development entry into
   `{ types, default }` conditions over `./dist/`. The committed
   `publishConfig.exports` must equal its output byte-for-byte, verified by
   the cached `check-pack-manifests` Vite+ task on the build path.
3. **check-pack-manifests also enforces**: one shared release version across
   all workspace packages, `sideEffects: false` + `files: ["dist"]` +
   engine floors on libraries, the CLI bin layout, and that pack derivation
   still resolves for every package (catching deleted-source drift without
   building).
4. **The CLI bundles workspace packages; npm dependencies stay external.**
   `@klyro/*` sit in the CLI's `devDependencies`, which tsdown compiles into
   `dist/`; Citty, Clack, Effect, and yaml remain declared runtime
   dependencies and stay external per the PRD externalization default. The
   published `@klyro/cli` tarball is therefore self-contained apart from its
   declared npm dependencies and works through npm, `npx`, and `pnpm dlx`
   before any sibling package is published.
5. **Every full build proves shippability.** The root build chain runs
   `check-goldens → check-pack-manifests → pnpm -r build → pack-smoke`;
   `scripts/pack-smoke.ts` packs real tarballs, verifies the publishConfig
   rewrite landed, ESM-imports every published subpath of every library,
   clean-installs the CLI tarball into a throwaway consumer, and drives it
   through validate → plan → generate plus both documented failure exit
   codes.

## Consequences

### Positive

- POS-001: No second hand-written declaration of the API surface can exist;
  exports-map edits are automatically reflected in pack output.
- POS-002: Publish-time manifests are generated artifacts under version
  control and gate-checked, not hand-synced copies.
- POS-003: The CLI distributes as one package; v0.1 needs no coordinated
  multi-package release automation.
- POS-004: Packed bytes are exercised end-to-end on every full build, not
  merely at release time.

### Negative

- NEG-001: Library consumers cannot clean-install interdependent library
  tarballs before they are published (pnpm registry-only resolution);
  pack-smoke covers them by content inspection plus direct dist imports,
  and true registry installation is part of the publishing procedure.
- NEG-002: The CLI's bundle includes workspace package code, so the shipped
  artifact couples to their compiled output — acceptable because package
  boundaries are enforced at source level and the packages remain
  independently buildable and publishable.

## Alternatives Considered

### ALT-001: Enumerate entries in each build script or config

- Description: List source files explicitly in `build` scripts or per-
  package configs.
- Rejection Reason: Duplicates the exports map by hand; guaranteed drift
  with zero enforcement.

### ALT-002: Wildcard `./*` pack entry

- Description: Let tsdown glob all of src/.
- Rejection Reason: Packs internal modules into the tarball surface,
  recreating the barrel problem ADR-0001 removed.

### ALT-003: Point workspace exports at dist and always build first

- Description: Single exports map targeting built output.
- Rejection Reason: Breaks running tests and tools straight from a fresh
  clone; forces build-before-test ordering on every workflow.

### ALT-004: CLI keeps @klyro/* as external runtime dependencies

- Description: Publish five coordinated packages; CLI installs siblings.
- Rejection Reason: Makes npx/dlx unusable until a synchronized multi-
  package release exists; pnpm cannot resolve unpublished sibling tarballs,
  blocking honest consumer testing in v0.1.

## Implementation Notes

- IMP-001: tsdown defaults `fixedExtension` to `platform === "node"`,
  pinning ESM output to `.mjs`/`.d.mts`; klyro packages set
  `fixedExtension: false` so `"type": "module"` packages emit plain
  `.js`/`.d.ts`, matching the derived publish targets.
- IMP-002: `cliVersion()` walks up to the nearest `@klyro/cli/package.json`
  instead of using a fixed relative path, which resolves correctly both from
  sources and from packed layouts (caught by pack-smoke).
- IMP-003: `generate` writes into the process working directory; the smoke
  test runs it inside the target project directory.
- IMP-004: Validation evidence at adoption: `vp run build` green
  (goldens + manifest gate + five package builds + 60-check pack-smoke),
  `vp check` and `vp test` green. The build path deliberately keeps the
  two gates as cached Vite+ tasks but runs recursion and smoke outside
  Vite Task (`pnpm -r build`, then `node scripts/pack-smoke.ts` directly):
  vite-plus 0.2.9 rejects a per-task `cache: false`, and inlining this
  chain into its task graph both replays stale output (the smoke task's
  empty fingerprint) and, via root-script self-recursion pruning, lets
  pack-smoke start before the recursive builds finish on cold caches.

## References

- REF-001: ADR-0001 (exports map is the API contract; barrels banned).
- REF-002: Klyro PRD Phase 6 exit criteria; "Package-build tests";
  "CLI packaging"; AD-017/AD-019.
