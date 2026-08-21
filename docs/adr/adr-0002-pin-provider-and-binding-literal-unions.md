---
title: Pin ProviderStatus and BindingKind literal unions at the schema level
status: Accepted
date: 2026-08-21
authors: Agustinus Nathaniel (maintainer)
tags:
  - schema
  - validation
  - api-stability
supersedes: ""
superseded_by: ""
---

# ADR-0002: Pin ProviderStatus and BindingKind literal unions at the schema level

## Status

**Accepted**

## Context

The PRD defines the concepts of provider lifecycle status and binding kind but
does not pin their literal sets. The Phase 1 implementation chose:

- `ProviderStatus`: `experimental | supported | deprecated`
  (`src/schema/provider.ts`)
- `BindingKind`: `native | mcp | runtime-extension`
  (`src/schema/binding.ts`)

These choices are currently encoded only as Effect Schema `Literals(...)` calls.
Left unpinned as mere implementation detail, the literal sets risk silent drift
as the provider catalog grows toward Phase 2: a contributor could add a status
or binding kind locally, producing specs that other tooling rejects or
misinterprets without any recorded decision.

## Decision

1. `ProviderStatus` and `BindingKind` literal unions are **frozen as
   schema-level constants exported from their schema modules**
   (`schema/provider.ts`, `schema/binding.ts`). They are part of the public API
   via the explicit subpath exports map (ADR-0001).
2. **Adding a literal requires an ADR amendment** to this document — not a
   drive-by edit of the literals array.
3. **Unknown literals fail decode**, consistent with the strict-decode posture:
   any value outside the pinned set is rejected with a typed issue, never
   coerced or warned-and-passed.

## Consequences

### Positive

- POS-001: The accepted vocabulary for provider status and binding kind is
  visible, versioned, and reviewable instead of implicit in source.
- POS-002: Decode failures catch drift immediately — a spec authored against an
  unpinned literal cannot pass validation anywhere in the workspace.
- POS-003: Downstream renderers and platform packages can switch on the pinned
  sets exhaustively without default-case guesswork.

### Negative

- NEG-001: Extending the catalog vocabulary now carries documentation overhead
  (an ADR amendment) on top of the code change.
- NEG-002: Legitimate new statuses or binding kinds are blocked until the
  amendment lands, adding latency to catalog growth.

## Alternatives Considered

### ALT-001: Open string type

- Description: Type `ProviderStatus` and `BindingKind` as plain strings and
  validate only non-emptiness.
- Rejection Reason: No validation — any typo or invented literal decodes
  successfully, defeating strict decode and making downstream behavior
  undefined for unknown values.

### ALT-002: Enum per consumer

- Description: Let each consuming package (renderer, CLI, platform) define its
  own enum of acceptable statuses/kinds.
- Rejection Reason: Fragmentation — the sets would diverge across packages,
  reintroducing silent drift at package boundaries instead of eliminating it.

## Implementation Notes

- IMP-001: The constants live in `src/schema/provider.ts` (`ProviderStatus`)
  and `src/schema/binding.ts` (`BindingKind`) and are exported through the
  `./schema/provider` and `./schema/binding` subpaths.
- IMP-002: Unknown-literal rejection is covered by existing tests
  (`rejects unknown binding kinds`, invalid-status descriptor cases).

## References

- REF-001: Review follow-up from Phase 1 approval.
- REF-002: Klyro PRD, Architectural Decision Log, AD-022 (fail-loud).
