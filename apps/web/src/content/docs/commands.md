---
title: Commands
description: Every rigstead command, its flags, and what it does.
---

Every command takes `--dir <path>`, defaulting to the current folder.

| Command                            | What it does                                                                                           |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `rigstead create [name]`           | Make a project folder named after the setup, with generated files.                                     |
| `rigstead up`                      | Start the agent, wait until healthy, then print the address and where the sign-in password is.         |
| `rigstead setup`                   | Open the agent's own setup wizard inside the container. On Coolify, print what to run in its Terminal. |
| `rigstead down`                    | Stop the agent. Your data stays in its volumes.                                                        |
| `rigstead status`                  | Show whether the agent is running and healthy.                                                         |
| `rigstead logs [--follow]`         | Show the agent's logs, following new lines with `--follow` (Docker only).                              |
| `rigstead update [--to <release>]` | Show what changes, ask, then update. With Docker, runs the agent's own backup first where it has one.  |
| `rigstead add <items...>`          | Add tool packs or keys, for example `add git OPENAI_API_KEY`.                                          |
| `rigstead remove <items...>`       | Remove tool packs or keys. Removing a key also deletes it from `.env`.                                 |

## Creating a setup

```sh
rigstead create my-agent --agent hermes --target docker --yes
rigstead create my-code --agent opencode --target coolify --domain code.example.com --tools git,node --keys OPENCODE_API_KEY
```

| Flag        | Meaning                                                     |
| ----------- | ----------------------------------------------------------- |
| `--agent`   | `hermes` or `opencode`.                                     |
| `--target`  | `docker` (this computer) or `coolify`.                      |
| `--release` | Pin a release other than the catalog release.               |
| `--port`    | Port on this computer. Docker only, optional.               |
| `--domain`  | Domain for the agent. Coolify only, required there.         |
| `--tools`   | Comma separated tool pack names, for agents that have them. |
| `--keys`    | Comma separated key names you will fill in yourself.        |
| `--yes`     | Use the suggested name and don't offer to start it.         |

`update` shows what will change and asks before it runs. For Hermes on Docker it runs
Hermes' own backup first, even when Hermes is stopped. On Coolify it tells you how to back up. `down` stops the agent and keeps your data; deleting it is a deliberate Docker command
(`docker compose down --volumes`), never part of `down`.
