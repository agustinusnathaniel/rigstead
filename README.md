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
vp install

# create a complete project interactively, or work from a klyro.yaml file:
klyro create
klyro validate --config klyro.yaml
klyro plan --config klyro.yaml
klyro generate --config klyro.yaml   # writes into the working directory
```

`validate`, `plan`, and `generate` accept the specification either as the
positional path or via `--config <path>`; both `--config path` and
`--config=path` are supported.

A generated project is plain Docker Compose plus configuration; it stays
usable after removing Klyro.

## CLI workflow

The commands share one versioned `klyro.yaml` source document:

| Command                         | Purpose                                            | Writes files? |
| ------------------------------- | -------------------------------------------------- | ------------- |
| `klyro create [DIR]`            | Collect selections and generate a complete project | Yes           |
| `klyro validate SPEC`           | Decode and resolve a specification                 | No            |
| `klyro plan SPEC --out DIR`     | Preview topology, artifacts, actions, and diffs    | No            |
| `klyro generate SPEC --out DIR` | Render and write the deployment project            | Yes           |

`validate`, `plan`, and `generate` accept `SPEC` positionally or with
`--config <path>`; `--json` emits machine-readable output without terminal
decoration. `create` requires `--name` and `--runtime` in non-interactive use;
optional selections include `--memory`, `--interfaces`, and model flags.

`create` and `generate` both include `klyro.yaml` in the output directory.
`create` serializes its decoded selections canonically; `generate` preserves
the validated source text exactly, including comments and line endings. This
makes a project portable when its source specification lived elsewhere.
`create --yes` confirms replacement of conflicting project files.

### Safe regeneration

All planned destinations are validated and inspected before the first write.
The default policy refuses conflicts. For `generate`, use
`--overwrite-owned` to replace files carrying Klyro's managed marker while
preserving foreign files, or use `--force` to replace every planned conflict.
Unplanned files are never touched. Exact byte matches are skipped; a
conflicting `klyro.yaml` requires an explicit overwrite policy.

`plan` is always read-only, and failed validation, resolution, planning, or
rendering occurs before mutation. Interactive cancellation exits with `130`
and leaves no partial project.

### Operating the generated project

Generated Compose files are standard Docker Compose and do not require a Klyro
daemon or hosted service:

```bash
cd my-agent
cp .env.example .env       # fill in the referenced variable names
docker compose config       # inspect the resolved Compose model
docker compose up -d
docker compose down
```

`klyro.yaml` and `.env.example` contain environment-variable names and
documentation, never live secret values. `.env` is ignored by the generated
`.gitignore`; keep it local or use your normal secret-management workflow.

## Documentation

- The user-facing docs site lives in [`apps/docs`](apps/docs) (`pnpm -F @klyro/docs dev`); its source content adapts these topic docs.
- [Specification reference](docs/specification.md) — `klyro.yaml` shape, fields, and secrets.
- [Provider guide](docs/providers.md) — support matrix, bindings, and provider contribution checklist.
- [Effect boundaries](docs/effect-boundaries.md) — where effects, pure functions, and CLI adapters belong.
- [Upgrade procedure](docs/upgrading.md) — controlled Effect and Vite+ beta upgrades.
- [Release and publishing procedure](docs/releasing.md) — preflight, package order, and registry checks.
- [Limitations and non-goals](docs/limitations.md) — the v0.1 scope and operational caveats.

### Exit codes

|  Code | Meaning                                                                 |
| ----: | ----------------------------------------------------------------------- |
|   `0` | Success                                                                 |
|   `1` | Unexpected defect (details only with `KLYRO_VERBOSE=1`)                 |
|   `2` | Invalid command, usage, or schema/configuration input                   |
|   `3` | Unsupported or incompatible stack                                       |
|   `4` | Planning, rendering, unsafe-path, overwrite, or filesystem failure      |
|   `5` | Reserved for unavailable external tools or external validation failures |
| `130` | User cancellation                                                       |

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
by the [release and publishing procedure](docs/releasing.md) once versions go live.
