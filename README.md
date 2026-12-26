# rigstead

A home for your self-hosted agents. Pick Hermes or OpenCode, and rigstead sets it up, runs it, keeps it updated, and can put it on your Coolify server.

You need Node.js 24.16 or newer, and Docker if the agent runs on this computer.

```sh
npx rigstead@latest create
```

This is an early version. Coolify support hasn't been tested on a real server yet.

`create` asks a few questions, then offers to start the agent and open the agent's own setup.

| Command          | What it does                                                    |
| ---------------- | --------------------------------------------------------------- |
| `create [name]`  | Make a new setup                                                |
| `up`             | Start it, or apply changes to `rigstead.yaml`                   |
| `setup`          | Open the agent's own setup                                      |
| `status`, `logs` | See how it's doing                                              |
| `add`, `remove`  | Change tool packs and keys                                      |
| `update`         | Move to a newer release, after a backup where the agent has one |
| `down`           | Stop it and keep its data                                       |

rigstead owns everything outside the agent: image, storage, port, sign-in, updates. Providers, models, chat channels and memory belong to the agent's own commands. [docs/design.md](docs/design.md) explains why.

## Layout

- `packages/core`: the agent catalog, the `rigstead.yaml` format and the file generator
- `apps/cli`: the `rigstead` command
- `apps/web`: the website with the chooser and the docs

## Development

With Node.js 24.16 or newer and [Vite+](https://viteplus.dev):

```sh
vp install
vp check                                  # format, lint and types
vp test                                   # tests, no Docker needed
node apps/cli/src/main.ts                 # the CLI from source
pnpm --filter @rigstead/web dev           # the website
```
