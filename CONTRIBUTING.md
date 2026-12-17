# Contributing

Read [docs/design.md](docs/design.md) first. The main rule: if the agent's own CLI already does it, rigstead doesn't.

## Adding an agent

1. Run its official image by hand. Find out where it keeps data, how it reports health, how sign-in works and which command sets it up.
2. Add it to `packages/core/src/catalog.ts`, and its health check and mounts to `compose.ts`.
3. Run `vp test -u` and read the new files in `packages/core/tests/approved`.
4. Run it for real: `create`, `up`, `setup`, `update`, `down`.

## Adding a place to run

Add it to `targets` in the catalog, describe how its Compose file differs in `compose.ts`, and write an adapter that implements `TargetAdapter` in `apps/cli/src`.

## Before a pull request

`vp check`, `vp test` and `pnpm -r build` have to pass.

If someone using the `rigstead` command would notice your change, run `pnpm changeset`, choose patch or minor, and describe it for them. The command includes `packages/core`, so changes there count too. The website, docs and tests don't need one.

## Releases

Merging a changeset opens a pull request called "chore: version packages", which sets the new version and writes `apps/cli/CHANGELOG.md`. Merging that one publishes to npm and makes a GitHub release. GitHub doesn't run checks on that pull request, so the release workflow runs them on `main` before it publishes.
