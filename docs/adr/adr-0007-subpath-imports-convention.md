---
title: Intra-package imports use Node subpath imports (#)
status: Accepted
date: 2026-08-21
authors: Agustinus Nathaniel (maintainer)
tags:
  - module-resolution
  - developer-experience
  - conventions
supersedes: ""
superseded_by: ""
---

# ADR-0007: Intra-package imports use Node subpath imports (#)

## Status

**Accepted**

## Context

The maintainer requested that intra-package imports read as absolute paths,
matching the house style used across personal repositories: `@/*` tsconfig
path aliases paired with vite-plus `tsconfigPaths`, so every import states
its position from the package root instead of `../..` climbing.

Analysis of klyro's execution model found a property the house style does
not survive: klyro's CLI integration tests spawn the raw entry point —
`node apps/cli/src/main.ts` — under Node's native TypeScript stripping, and
pack-smoke drives real built bytes the same way. tsconfig path aliases are
purely a TypeScript/compiler concept; raw Node never reads them. A migration
to `@/*` would therefore pass type-aware lint, vitest, and tsc while
crashing only inside spawn-based tests (and packed smoke runs) — the latest,
most confusing possible failure point.

The remaining constraint is that files executed by raw Node must keep plain,
natively-resolvable specifiers: scripts/ modules run directly via
`node scripts/*.ts`, so they keep relative imports between siblings.

## Decision

1. **Node subpath imports are klyro's intra-package convention.** Every
   package/app manifest declares `"imports": { "#*": "./src/*" }`
   (@klyro/core, @klyro/catalog, @klyro/renderer-compose,
   @klyro/platform-node, @klyro/cli). Specifiers are written from the src
   root (`#schema/binding.ts` → `./src/schema/binding.ts`), in both source
   and test files.
2. **The mechanism is native at every layer klyro runs on**: Node ESM
   resolves `imports` fields natively (including under type-stripping for
   raw spawns), TypeScript nodenext honors them without tsconfig paths,
   vitest/Vite resolves them, and tsdown/rolldown bundles them away so no
   `#` specifier ships in dist output or tarballs.
3. **Explicit `.ts` extensions are retained** on aliased specifiers
   (`#schema/binding.ts`, not `#schema/binding`). Raw-node type stripping
   performs no extension inference: the mapped target must resolve exactly,
   and the explicit extension keeps source and packed resolution identical.
4. **Cross-package imports stay on `@klyro/*` subpaths** through the exports
   maps (ADR-0001); the `#` space is strictly intra-package. Root
   `scripts/*.ts` keep sibling-relative imports — they live outside any
   manifest carrying an `imports` field and need no aliasing for
   same-directory references.

## Consequences

### Positive

- POS-001: Imports state position from the package root; moving a file no
  longer rewrites its dependents' `../..` chains.
- POS-002: One aliasing mechanism covers all execution contexts — raw node
  spawns, vitest, tsc/nodenext, and bundling — with zero configuration glue.
- POS-003: Internal structure is decoupled from the public exports map;
  renaming internal directories cannot break consumers.
- POS-004: The failure mode of an unmapped specifier is loud and immediate:
  raw Node throws ERR_PACKAGE_IMPORT_NOT_DEFINED at load time rather than
  silently resolving through compiler-only magic.

### Negative

- NEG-001: The `imports` field is per-manifest, so each new workspace
  package must repeat `"#*": "./src/*"` — three lines, but easy to forget
  until the first intra-package import fails to resolve.
- NEG-002: Two alias vocabularies now coexist: `#` for inside a package and
  `@klyro/<pkg>/<subpath>` for across packages; contributors must know which
  boundary they are crossing.

## Alternatives Considered

### ALT-001: House-style @/* tsconfig paths + vite-plus tsconfigPaths

- Description: Mirror personal-repo convention: root tsconfig `@/*` mapping
  per package plus vite-plus tsconfigPaths for vitest.
- Rejection Reason: Unresolvable under raw node without rearchitecting test
  execution — klyro's spawn-based CLI suite executes `src/main.ts` directly,
  where tsconfig paths do not exist; lint/vitest would stay green while the
  integration suite crashed late.

### ALT-002: Status-quo relative imports

- Description: Keep `./x.ts` / `../x/y.ts` specifiers everywhere.
- Rejection Reason: Rejected by maintainer directive (absolute-path ergonomics
  matching house style) and by review ergonomics: deep `../` chains obscure
  module identity and churn on every move.

### ALT-003: Self-referencing own-package-name imports via the exports map

- Description: Import internals as `@klyro/core/schema/primitives` from
  within @klyro/core, relying on self-reference resolution.
- Rejection Reason: Conflates public API surface with internal structure —
  every internal module referenced this way must exist in the exports map,
  effectively forcing publication of internal modules and eroding the
  ADR-0001 boundary.

## Implementation Notes

- IMP-001: The `imports` field is inserted beside `exports` in each manifest;
  pack entry derivation (ADR-0006) reads only `exports`/`bin`, so packing is
  unaffected, while tsdown/rolldown resolves `#` at bundle time — verified by
  grepping extracted tarball contents for residual `#"` specifiers.
- IMP-002: Aliased specifiers appear in test files too (`../src/x.ts` →
  `#x.ts`); the field applies to every module inside the package directory,
  keeping one spelling per target regardless of importing directory depth.
- IMP-003: Validation evidence at adoption: `vp check` green (type-aware),
  `vp test` green including the raw-spawn CLI integration suite, goldens and
  full build/pack-smoke chain green with no `#` specifier surviving into
  packed artifacts.

## References

- REF-001: Node.js documentation — Packages: `imports` (subpath imports).
- REF-002: ADR-0001 (explicit subpath exports define the public API; the
  cross-package half of this convention).
- REF-003: ADR-0006 (pack entries derive from manifests; bundling away of
  internal specifiers is verified by pack-smoke).
