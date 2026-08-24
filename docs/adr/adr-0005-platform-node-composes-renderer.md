---
title: Platform-node composes the Compose renderer behind a stage seam
status: Accepted
date: 2026-08-21
authors: Agustinus Nathaniel (maintainer)
tags:
  - platform
  - renderer
  - composition
  - architecture-boundaries
supersedes: ""
superseded_by: ""
---

# ADR-0005: Platform-node composes the Compose renderer behind a stage seam

## Status

**Accepted**

## Context

The PRD system diagram (Package dependency direction, ~lines 1046-1063)
declares `packages/platform-node ─────> packages/core` as the only dependency
edge leaving platform-node. Phase 4 added the application shell's generation
workflow — load → validate → resolve → plan → render → write — and the shell
must own those pipeline stages, which required a second edge:
`packages/platform-node → packages/renderer-compose`.

This deviates from the declared diagram. Before accepting it, two checks were
made:

- The normative constraint "packages/platform-node must not own domain
  decisions" (PRD ~line 1069) still holds: planning and rendering decisions
  remain exclusively in `@klyro/renderer-compose` / `@klyro/core`; platform-node
  only orchestrates them.
- No cycle exists: `@klyro/renderer-compose` depends only on `@klyro/core`,
  so the added edge keeps the package graph a DAG.

On that basis the composition direction was judged an acceptable deviation
from the (non-normative) diagram.

## Decision

Allow `packages/platform-node` to compose pure renderer functions from
`@klyro/renderer-compose`, but strictly behind a renderer-generic seam:

1. **The seam is generic.** `GenerateStages` in
   `packages/platform-node/src/app/shell.ts` is a plain record of stage
   functions (`plan` → `render` → `write`) over core types only
   (`ResolvedStack`, `DeploymentPlan`, `ArtifactSet`);
   `runGenerateWorkflow` consumes any such record and knows nothing about
   Compose.
2. **Compose-specific wiring is opt-in.** The only place that names Compose
   types is the convenience constructor `composeGenerateStages(profile)`;
   callers who want a validate-only pipeline never touch it, and a future
   renderer would get its own constructor rather than changes inside the
   shell.

Concretely: planning/rendering decisions stay exclusively in
renderer-compose/core; platform-node contributes orchestration, typed error
normalization, and the safe write stage.

## Consequences

### Positive

- POS-001: The application shell owns the full plan/render/write pipeline as
  the PRD intends for Phase 4, with rendering completing before any byte is
  written.
- POS-002: The seam (`GenerateStages`) is renderer-generic — adding a second
  renderer means writing one new constructor, not modifying workflow code.
- POS-003: No package cycle; both edges point toward `@klyro/core`.
- POS-004: Compose leakage into the shell is reviewable at a single named
  function instead of being diffused through the module.

### Negative

- NEG-001: The declared graph in the PRD (~lines 1046-1063) is stale until
  amended: it shows platform-node → core only. A PRD amendment should add the
  `platform-node ──> renderer-compose` edge.
- NEG-002: Because platform-node imports renderer-compose directly, there is
  a standing risk of Compose specifics creeping into shell code. Mitigated by
  the opt-in-constructor convention above, enforceable in review: shell code
  outside `composeGenerateStages` must not reference Compose types.

## Alternatives Considered

### ALT-001: Strict-diagram compliance via a future separate app package

- Description: Keep platform-node free of renderer imports by moving the
  generation workflow into a dedicated application package that depends on
  both platform-node and renderer-compose.
- Rejection Reason: Ceremony without boundary benefit at the current project
  size — it would add a package whose only content is three lines of wiring.
  Revisit if the workflow grows or a second app appears.

### ALT-002: Dependency inversion via caller-injected stage effects only

- Description: Make platform-node depend on nothing but core; require every
  caller (CLI entry points) to inject the plan/render stage effects from the
  renderer themselves.
- Rejection Reason: Forces every consumer to re-wire identical plumbing and
  pushes composition knowledge out of the library that exists to provide it.
  Revisit if a second renderer arrives in v0.2 and the constructor convention
  stops containing the coupling.

## Implementation Notes

- IMP-001: The seam lives in `packages/platform-node/src/app/shell.ts`
  (`GenerateStages`, `runGenerateWorkflow`); the Compose constructor is
  `composeGenerateStages(profile)` next to it. Keep `GenerateStages`
  generic — any new renderer integration gets its own constructor beside
  this one.
- IMP-002: Raw writer failures (`FileSystemOpError`) are normalized to
  `FileWriteError` at the same seam so `exitCodeFor` stays total over the
  whole workflow error union.
- IMP-003: The cached `check-goldens` task inputs must include
  `packages/catalog/src/**` once deployment profiles are sourced from
  `@klyro/catalog` — done proactively this phase — so golden comparisons
  cannot cache-hit across catalog changes.

## References

- REF-001: Klyro PRD, Package dependency direction diagram (~lines
  1046-1063) and Constraints (~line 1069).
- REF-002: `packages/platform-node/src/app/shell.ts`, `GenerateStages`,
  `runGenerateWorkflow`, `composeGenerateStages`.
- REF-003: `packages/renderer-compose/package.json` — depends on
  `@klyro/core` only.
- REF-004: Root `vite.config.ts`, `check-goldens` task inputs.
