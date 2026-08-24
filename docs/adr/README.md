# Architecture Decision Records

Implementation-level ADRs for Klyro. Each record follows the front-matter
template used across this directory (title, status, date, authors, tags,
supersedes/superseded_by) and documents one decision with its context,
consequences, alternatives, implementation notes, and references.

> **Scope note:** Strategic and product-level decisions live in the PRD
> Architectural Decision Log (AD-001..AD-024) in `docs/plans/PRD.md`. This
> directory holds implementation-level ADRs only, numbered from 0001.

## Index

| ADR                                                                      | Title                                                                 | Status   |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------- | -------- |
| [ADR-0001](adr-0001-no-barrel-files-explicit-subpath-exports.md)         | No barrel files; explicit subpath exports define the public API       | Accepted |
| [ADR-0002](adr-0002-pin-provider-and-binding-literal-unions.md)          | Pin ProviderStatus and BindingKind literal unions at the schema level | Accepted |
| [ADR-0003](adr-0003-canonical-json-in-core-yaml-at-platform-boundary.md) | Canonical JSON in core; YAML conversion at the platform boundary      | Accepted |
| [ADR-0004](adr-0004-binding-selection-self-binding-fallback.md)          | Binding selection — external bindings win over self-binding fallbacks | Accepted |
| [ADR-0005](adr-0005-platform-node-composes-renderer.md)                  | Platform-node composes the Compose renderer behind a stage seam       | Accepted |
| [ADR-0006](adr-0006-pack-entries-derive-from-manifests.md)               | Pack entries derive mechanically from package manifests               | Accepted |
| [ADR-0007](adr-0007-subpath-imports-convention.md)                       | Intra-package imports use Node subpath imports (#)                    | Accepted |
| [ADR-0008](adr-0008-documentation-platform.md)                           | User-facing docs are an Astro Starlight site under apps/docs          | Proposed |
