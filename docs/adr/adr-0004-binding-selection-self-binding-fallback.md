---
title: Binding selection — external bindings win over self-binding fallbacks
status: Accepted
date: 2026-08-21
authors: Agustinus Nathaniel (maintainer)
tags:
  - resolution
  - bindings
  - determinism
  - fallback-semantics
supersedes: ""
superseded_by: ""
---

# ADR-0004: Binding selection — external bindings win over self-binding fallbacks

## Status

**Accepted**

## Context

The resolver's `chooseBindings` step selects which `Binding`s apply to a set of
selected providers. Two kinds of binding target the same capability:

- **External bindings**: an integrating provider (e.g. Telegram, Hermes WebUI)
  binds a capability supplied by a different selected provider.
- **Self-bindings**: a provider binds a capability it supplies itself. These
  act as built-in fallbacks — e.g. Hermes' `hermes-memory-provider` capability
  is satisfied by its own built-in memory backend unless an external memory
  service (Mnemosyne) is selected.

The PRD specifies _that_ providers may bind capabilities but does not specify
what happens when an external binding and a self-binding both target the same
capability. Without a defined rule, resolution would be ambiguous exactly where
the flagship v0.1 flow lives: selecting Mnemosyne alongside Hermes must not
also activate Hermes' built-in memory backend.

## Decision

1. **External bindings win over self-binding fallbacks on the same
   capability.** When a provider's self-binding targets a capability that also
   has at least one explicit external binding from another selected provider,
   the external bindings are chosen and the self-binding is dropped.
2. **Deterministic first-claim ordering otherwise.** When no overlap exists,
   bindings are emitted in the order their capabilities are first claimed
   during iteration; within one capability, at most one binding per
   integrating provider is kept (first in iteration order wins).

This rule is implemented in `chooseBindings`
(`packages/core/src/resolve.ts`) and documented in that function's docstring
plus the `packages/catalog/src/providers/hermes.ts` module header; it is
directly exercised by the resolver tests.

## Consequences

### Positive

- POS-001: Selecting Mnemosyne cleanly disables Hermes built-in memory — no
  duplicate memory backends are configured for the same capability.
- POS-002: Resolution stays deterministic: identical inputs always yield the
  same chosen-binding order, independent of map or iteration quirks.
- POS-003: Built-in fallbacks remain usable with zero configuration when no
  external alternative exists (Hermes works out of the box).
- POS-004: The rule is pure domain logic, directly unit-testable without any
  platform boundary involvement.

### Negative

- NEG-001: Until reconciled, the fallback-vs-explicit precedence semantics
  live in this ADR rather than the PRD; the two documents can drift until the
  PRD references this record.
- NEG-002: Phase 3 conflict machinery must respect this rule — any future
  conflict detection or user override feature has to treat "self-binding
  dropped due to external binding" as resolved, not as a warning condition.

## Alternatives Considered

### ALT-001: Keep both bindings

- Description: Choose the self-binding and every external binding for the
  same capability, letting downstream configuration merge sort out overlaps.
- Rejection Reason: Produces duplicate services for one capability (two
  memory backends attached to one runtime), which is a deployment conflict,
  not a resolvable merge.

### ALT-002: Hard error on overlap

- Description: Fail resolution whenever an external binding and a self-binding
  target the same capability, forcing users to disable the built-in backend
  explicitly.
- Rejection Reason: Makes the built-in memory unusable alongside Mnemosyne
  through no fault of the specification author; the fallback exists precisely
  so the simple case needs no extra configuration.

### ALT-003: Defer to a PRD amendment

- Description: Leave the behavior unspecified until the PRD defines
  fallback-vs-explicit precedence, and block Phase 2 resolution on it.
- Rejection Reason: The implementation needs defined behavior now to be
  deterministic and testable; the PRD can reference this ADR later once the
  semantics have proven stable.

## Implementation Notes

- IMP-001: Implemented in `chooseBindings`
  (`packages/core/src/resolve.ts`): bindings group by target capability;
  per capability, external bindings (`integration !== runtime`) replace the
  whole group when present, otherwise the full group (including the
  self-binding) is emitted in claim order.
- IMP-002: The rule is pinned by dedicated resolver tests covering both
  directions: Mnemosyne-selected drops `hermes-builtin-memory`; Hermes-only
  keeps it.
- IMP-003: `vp check` and `vp test` are green after the change.

## References

- REF-001: Klyro PRD, Binding semantics (providers may bind capabilities they
  require from other providers).
- REF-002: `packages/core/src/resolve.ts`, `chooseBindings` docstring.
- REF-003: `packages/catalog/src/providers/hermes.ts`, module header.
