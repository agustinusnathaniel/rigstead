---
title: No barrel files; explicit subpath exports define the public API
status: Accepted
date: 2026-08-21
authors: Agustinus Nathaniel (maintainer)
tags:
  - architecture
  - module-boundaries
  - public-api
supersedes: ""
superseded_by: ""
---

# ADR-0001: No barrel files; explicit subpath exports define the public API

## Status

**Accepted**

## Context

During Phase 1 scaffolding, `packages/core/src/index.ts` was created as a barrel
module (`export * from "./schema/..."`, `export * from "./resolve.ts"`) out of
habit rather than deliberate design. Barrel files are an anti-pattern for this
workspace:

- **Tree-shaking degradation**: re-export aggregators defeat bundler and
  packager dead-code elimination because every consumer transitively pulls the
  full module graph.
- **Circular-import risk**: barrels sit at the top of the dependency graph and
  are the most common accidental cycle participant as modules grow.
- **Compile-time cost**: every change to any schema module invalidates the
  barrel and forces downstream type-checking of the entire aggregate surface.
- **Ambiguous public API**: `export *` makes it impossible to tell which
  symbols are intentional public surface versus incidental implementation
  leakage.

Klyro's Architecture Principles (PRD) demand determinism and explicitness.
An implicit, unbounded re-export surface contradicts both.

## Decision

1. **No barrel modules anywhere in the workspace.** `index.ts`
   re-export files are banned in all packages, including tests.
2. **The public API of a package is its `package.json` `exports` map**, with one
   explicit subpath entry per public module. For `@klyro/core` that is
   `./resolve` plus one `./schema/<module>` entry per schema file. No wildcard
   `"./*"` escape hatch is permitted.
3. **Consumers import modules directly** from their real paths
   (`@klyro/core/schema/stack-spec`, `../src/resolve.ts` inside the package),
   preserving the existing `.ts`-extension ESM style.

## Consequences

### Positive

- POS-001: The public API is precise and auditable — the exports map _is_ the
  API contract, reviewable in diffs.
- POS-002: Better tree-shaking and packing: consumers only pull the modules
  they import.
- POS-003: No barrel node in the import graph, eliminating the most common
  circular-import vector.
- POS-004: Faster incremental type-checking — editing one schema module no
  longer invalidates an aggregate export surface.

### Negative

- NEG-001: Import paths are longer and more specific than `from "@klyro/core"`.
- NEG-002: Adding a new public module requires updating the exports map —
  accepted friction, enforceable in code review.

## Alternatives Considered

### ALT-001: Single index barrel per package

- Description: Keep `src/index.ts` aggregating all modules behind a single
  `"."` export entry.
- Rejection Reason: Tree-shaking degradation, circular-import risk, compile-time
  cost, and ambiguous API surface — the exact problems this ADR removes.

### ALT-002: Wildcard `./*` exports map

- Description: Replace explicit entries with `"./*": "./src/*"` so any module
  is importable without map maintenance.
- Rejection Reason: An implicit, unbounded API surface — it recreates the
  barrel problem at the package boundary by making every internal file public
  by default.

### ALT-003: Single mega-module

- Description: Merge all schemas into one large module so there is nothing to
  aggregate.
- Rejection Reason: Destroys module cohesion; unrelated concerns (versioning,
  primitives, provider catalog, deployment planning) would share one change
  surface and one invalidation unit.

## Implementation Notes

- IMP-001: Tests import modules directly (`../src/schema/stack-spec.ts`,
  `../src/schema/parse.ts` style); no test resolves through an index file.
- IMP-002: `vp check` and `vp test` are green after the change (24 tests,
  2 files).
- IMP-003: Add-module checklist: when adding a public module to a package,
  add its explicit subpath to that package's `exports` map in the same PR.

## References

- REF-001: Klyro PRD, Architecture Principles (determinism, explicitness).
- REF-002: Klyro PRD, Architectural Decision Log, AD-024.
