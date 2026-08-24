# Klyro

Klyro is a composable stack generator for self-hosted AI agents: choose a
runtime and integrations, validate compatibility, and generate a
reproducible Docker Compose deployment you own. It is a CLI-first,
declarative compiler — not a runtime or control plane.

The product requirements live in [`docs/plans/PRD.md`](docs/plans/PRD.md);
implementation-level decisions in [`docs/adr/`](docs/adr/).

## Quickstart

Requirements: Node.js `>= 24.16`, pnpm `11.15.1` (via `packageManager`),
[Vite+](https://viteplus.dev) (`vp`) on PATH.

```bash
pnpm install

# create a project interactively, or work from a klyro.yaml file:
klyro create
klyro validate --config klyro.yaml
klyro plan --config klyro.yaml
klyro generate --config klyro.yaml   # writes into the working directory
```

A generated project is plain Docker Compose plus configuration; it stays
usable after removing Klyro.

## Development

All workspace tasks run through Vite+ from the repository root:

```bash
vp install          # install workspace dependencies
vp check            # format + lint + type-check
vp test             # test suite
vp run build        # full release-shaped build (see below)
```

`vp run build` chains the release-safety gates:

1. `check-goldens` — regenerates golden artifacts in memory and fails on any
   byte drift against the reviewed baselines (AD-023 prebuild gate);
2. `check-pack-manifests` — verifies one shared release version and that
   every package's publish-time exports map is exactly the derivation from
   its development exports map (ADR-0006);
3. `pnpm -r build` — builds every publishable package through `vp pack`
   in dependency order (pnpm's topological recursion, outside Vite Task's
   scheduler);
4. `pack-smoke` (invoked directly as `node scripts/pack-smoke.ts`, so it
   always executes against the fully built tree instead of replaying
   cached output) — packs real tarballs, validates their export maps and
   ESM imports, clean-installs the CLI into a throwaway project, and runs
   it through validate → plan → generate including documented failure
   codes.

## Repository layout

```text
apps/cli                 @klyro/cli — the klyro executable (Citty + Clack)
packages/core            @klyro/core — schemas, resolver, planning contracts
packages/catalog         @klyro/catalog — curated provider catalog
packages/renderer-compose @klyro/renderer-compose — Compose renderer
packages/platform-node    @klyro/platform-node — Effect services for Node
docs/plans/PRD.md        product requirements and technical plan
docs/adr/                architecture decision records
```

Pack entry points are derived mechanically from each package's manifest;
see [ADR-0006](docs/adr/adr-0006-pack-entries-derive-from-manifests.md).
Before cutting a release, run `vp run --no-cache check-clean-worktree`
(uncached, so the guard always executes); publishing itself is performed
by the documented procedure once versions go live.
