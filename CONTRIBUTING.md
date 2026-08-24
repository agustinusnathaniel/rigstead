# Contributing

Klyro is a composable stack generator for self-hosted AI agents: choose a
runtime and integrations, validate compatibility, and generate a reproducible
Docker Compose deployment you own.

## Repository layout

| Path                        | Package                   | Role                                             |
| --------------------------- | ------------------------- | ------------------------------------------------ |
| `apps/cli`                  | `@klyro/cli`              | The `klyro` executable (Citty + Clack)           |
| `packages/core`             | `@klyro/core`             | Schemas, resolver, planning contracts            |
| `packages/catalog`          | `@klyro/catalog`          | Curated provider catalog                         |
| `packages/renderer-compose` | `@klyro/renderer-compose` | Pure Compose renderer                            |
| `packages/platform-node`    | `@klyro/platform-node`    | Effect services for Node                         |
| `scripts/`                  | -                         | Release-safety gates (`node scripts/*.ts`)       |
| `docs/`                     | -                         | Internal engineering notes and ADRs              |
| `apps/docs`                 | `@klyro/docs`             | User-facing documentation site (Astro Starlight) |

## Toolchain requirements

- Node.js `>= 24.16` (raw TypeScript stripping is part of the execution model).
- pnpm `11.x`, pinned via `packageManager` in the root `package.json`.
- [Vite+](https://viteplus.dev) (`vp`) on PATH; all workspace tasks run
  through it from the repository root.

## Getting started

```bash
pnpm install   # or: vp install
vp check       # format + type-aware lint + type-check
vp test        # full test suite
```

A representative full build is `pnpm build`; it chains every release gate
(see the commands table below).

## Commands

| Command                                  | What it does                                                                                |
| ---------------------------------------- | ------------------------------------------------------------------------------------------- |
| `vp check`                               | Format, type-aware lint, type-check                                                         |
| `vp test`                                | Vitest suite; pass a path to scope it                                                       |
| `pnpm build` / `vp run build`            | Release-shaped chain: goldens gate, manifest gate, `pnpm -r build`, pack-smoke              |
| `vp run check-goldens`                   | Golden byte-drift gate (cached prebuild task)                                               |
| `vp run check-pack-manifests`            | Shared version + publish exports derivation gate (cached)                                   |
| `vp run --no-cache pack-smoke`           | Packs real tarballs and smoke-tests them in a throwaway consumer                            |
| `vp run --no-cache check-clean-worktree` | Release precondition guard (uncached by design)                                             |
| `pnpm -r build`                          | Builds each publishable package through `vp pack`; entries derive from manifests (ADR-0006) |
| `pnpm -F @klyro/docs dev`                | Docs site dev server (Astro)                                                                |
| `pnpm -F @klyro/docs build`              | Docs site production build                                                                  |

Per-package notes: packages run straight from source (development exports
map points at `./src/*.ts`), so tests need no prebuild; only packing and dist
work requires the build chain.

## Conventions

- TypeScript strict mode from the single root `tsconfig.json`; pure ESM
  everywhere (`"type": "module"`).
- Intra-package imports use Node subpath imports (`#*`, explicit `.ts`
  extensions) per [ADR-0007](docs/adr/adr-0007-subpath-imports-convention.md).
- Cross-package imports go through explicit `@klyro/*` subpath exports;
  barrel files are banned per [ADR-0001](docs/adr/adr-0001-no-barrel-files-explicit-subpath-exports.md).
- Conventional commits with package scopes: `feat(platform-node): ...`,
  `fix(cli): ...`, `docs: ...`.
- Respect the Effect boundaries described in
  [`docs/effect-boundaries.md`](docs/effect-boundaries.md): pure domain stays
  function-callable; orchestration lives in platform services.

## Testing expectations

- Tests are Vitest suites under each package's `tests/` directory.
- Golden byte-drift tests are release gates: the committed trees under
  `packages/renderer-compose/tests/goldens/**` are reviewed baselines.
  Never hand-edit them. Regenerate deliberately with:

  ```bash
  KLYRO_UPDATE_GOLDENS=1 vp test packages/renderer-compose/tests/goldens.test.ts
  ```

  Review the resulting diff like a product change.

## Where decisions live

- Strategic and product-level decisions: the Architectural Decision Log in
  [`docs/plans/PRD.md`](docs/plans/PRD.md).
- Implementation-level decisions: add
  `docs/adr/adr-NNNN-short-slug.md` copied from
  [`docs/adr/TEMPLATE.md`](docs/adr/TEMPLATE.md), and update the index in
  [`docs/adr/README.md`](docs/adr/README.md) in the same change.

## Documentation duties

- User-facing documentation lives in `apps/docs/src/content/docs/`; update it
  in the same PR as behavior or contract changes.
- Internal notes (procedures, boundaries, plans) live under `docs/`.

## PR expectations

- Clean `vp check` and `vp test` before requesting review.
- Describe the rationale, not just the diff; link the governing ADR or PRD AD
  entry when one applies.
- Golden diffs and export-map changes are reviewed as product changes.
