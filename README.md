# rigstead

> A home for your self-hosted agents

[![npm version](https://img.shields.io/npm/v/rigstead.svg)](https://www.npmjs.com/package/rigstead)
[![npm downloads](https://img.shields.io/npm/dm/rigstead.svg)](https://www.npmjs.com/package/rigstead)
[![License](https://img.shields.io/npm/l/rigstead.svg)](https://github.com/agustinusnathaniel/rigstead/blob/main/LICENSE)

rigstead sets up a self-hosted AI agent for you, runs it and keeps it updated. It works with [Hermes](https://github.com/NousResearch/hermes-agent) and [OpenCode](https://github.com/anomalyco/opencode), on your own computer with Docker or on your server with Coolify.

This is an early version. Coolify support hasn't been tested on a real server yet.

## Quick start

You need Node.js 24.16 or newer, and Docker if the agent runs on this computer.

```sh
npx rigstead@latest create
```

`create` asks a few questions, then offers to start the agent and open the agent's own setup. You can also give the answers up front:

```sh
npx rigstead@latest create my-agent --agent opencode --tools git,node --keys OPENAI_API_KEY
```

Prefer clicking? [Choose your setup on the website](https://klyro-bz4.pages.dev), then copy the command or download the files.

## What you get

A folder with a short `rigstead.yaml` and an ordinary Docker Compose project made from it. It runs without rigstead too.

- **Sign-in from the start.** On your computer, rigstead creates the password and keeps it in a private `.env`.
- **Updates you can check first.** You see what will change. With Docker, Hermes is backed up before it moves to a new release.
- **Your edits stay yours.** Put them in `compose.override.yaml`, which rigstead never touches.

Models, providers, chat channels and memory are set up with the agent's own commands.

## Commands

| Command          | What it does                                  |
| ---------------- | --------------------------------------------- |
| `create [name]`  | Make a new setup                              |
| `up`             | Start it, or apply changes to `rigstead.yaml` |
| `setup`          | Open the agent's own setup                    |
| `status`, `logs` | See how it's doing                            |
| `add`, `remove`  | Change tool packs and keys                    |
| `update`         | Move to a newer release of the agent          |
| `down`           | Stop it and keep its data                     |

Run them from the setup's folder, or point to it with `--dir`. The [command guide](https://klyro-bz4.pages.dev/commands/) lists every option.

## Contributing

[CONTRIBUTING.md](CONTRIBUTING.md) explains how to add an agent or a place to run, and how releases work. [docs/design.md](docs/design.md) explains what rigstead does and what it leaves to the agent.

### Layout

- `packages/core`: the agent catalog, the `rigstead.yaml` format and the file generator
- `apps/cli`: the `rigstead` command
- `apps/web`: the website with the chooser and the docs

### Development

With Node.js 24.16 or newer and [Vite+](https://viteplus.dev):

```sh
vp install
vp check                                  # format, lint and types
vp test                                   # tests, no Docker needed
node apps/cli/src/main.ts                 # the CLI from source
pnpm --filter @rigstead/web dev           # the website
```
