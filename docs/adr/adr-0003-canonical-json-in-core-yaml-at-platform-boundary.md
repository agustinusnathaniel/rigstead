---
title: Canonical JSON in core; YAML conversion at the platform boundary
status: Accepted
date: 2026-08-21
authors: Agustinus Nathaniel (maintainer)
tags:
  - serialization
  - core-boundary
  - determinism
supersedes: ""
superseded_by: ""
---

# ADR-0003: Canonical JSON in core; YAML conversion at the platform boundary

## Status

**Accepted**

## Context

The PRD makes YAML the human-authored specification format for Klyro stacks.
However, YAML parsing requires Node/platform dependencies (a YAML parser and,
transitively, filesystem or runtime assumptions) that would violate core's
environment-free constraint from the Architecture Principles: `@klyro/core`
must run without Node built-ins, CLI frameworks, or browser/framework imports.

Core currently implements canonical JSON serialization only
(`src/schema/serialize.ts`): deterministic key ordering with round-trip-safe
encode/decode through the canonical schemas. The question is where YAML text
becomes core-decodable data.

## Decision

1. **Core owns canonical JSON encode/decode**: deterministic key order,
   lossless round-trip, validated by the canonical Effect schemas. This is the
   only serialization format that exists inside `@klyro/core`.
2. **YAML text → plain-value conversion happens at the platform boundary** — a
   future platform package (e.g. `platform-node`) parses YAML into plain
   JavaScript values _before_ handing them to core's decoder.
3. **YAML never enters core**: no YAML parser dependency, no YAML AST type, and
   no YAML-aware code path anywhere inside the core package.

## Consequences

### Positive

- POS-001: Core remains environment-free — it depends only on Effect Schema and
  pure value semantics.
- POS-002: One canonical in-memory representation: every consumer (CLI,
  renderer, future platform packages) decodes identical plain values regardless
  of the authoring format.
- POS-003: Deterministic serialization is testable in isolation; round-trip
  guarantees hold for any source that produces plain values.

### Negative

- NEG-001: Platform packages must own YAML fidelity concerns (anchors, merge
  keys, comments) since core cannot see them; mistakes surface as plain-value
  shape errors at decode time rather than parse time in core.
- NEG-002: A second package boundary (`platform-node`) must exist before any
  user-facing YAML support ships.

## Alternatives Considered

### ALT-001: YAML parser inside core

- Description: Add a YAML parser dependency to `@klyro/core` so specs can be
  decoded directly from YAML text.
- Rejection Reason: Breaks the environment-free core constraint — pulls Node-
  oriented dependencies into the one package required to stay platform-neutral.

### ALT-002: Defer all serialization

- Description: Ship resolution logic first and add canonical serialization when
  renderers need it.
- Rejection Reason: Round-trip tests are Phase 1 exit criteria — deferring
  serialization would leave the schema layer unverified for losslessness and
  key-order determinism before downstream consumers build on it.

## Implementation Notes

- IMP-001: `src/schema/serialize.ts` provides `canonicalJsonStringify`;
  encode/decode flow through `src/schema/parse.ts`
  (`encodeResult` / `decodeUnknownResult`).
- IMP-002: Round-trip and key-order-independence tests exist in
  `tests/schema.test.ts` and pass post-change.
- IMP-003: The future `platform-node` package will depend on this decoder via
  the explicit subpath exports map (ADR-0001); the Phase 4 renderer work builds
  on the same plain-value contract.

## References

- REF-001: Klyro PRD, Configuration and Serialization.
- REF-002: Klyro PRD, Architecture Principles (environment-free core).
- REF-003: Phase 4 renderer dependency plan.
