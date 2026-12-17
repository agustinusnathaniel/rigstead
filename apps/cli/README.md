# rigstead

A home for your self-hosted agents. Pick Hermes or OpenCode, and rigstead sets it up with Docker on your computer, keeps it updated, and can put it on your Coolify server.

You need Node.js 24.16 or newer, and Docker if the agent runs on this computer.

```sh
npx rigstead@latest create
```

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

This is an early version. Coolify support hasn't been tested on a real server yet.

Guides: https://klyro-bz4.pages.dev
