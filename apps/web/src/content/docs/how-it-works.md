---
title: How it works
description: rigstead owns everything outside the agent. The agent's own CLI owns everything inside.
---

rigstead gives a self-hosted agent a home: it creates the project, runs it, keeps it updated and
can put it on a server. It stops at the agent's edge.

| Outside: rigstead                  | Inside: the agent's own CLI                      |
| ---------------------------------- | ------------------------------------------------ |
| Pinned image and extra tools       | Providers, models and logins                     |
| Volumes, port, health check        | Chat channels                                    |
| Sign-in password on your computer  | Memory and plugins                               |
| Deploying to Coolify               | Signing in with each provider                    |
| Updating, starting, stopping, logs | Diagnosis and backups, which rigstead only calls |

## One catalog, one generator

One shared core holds the catalog of agents, the `rigstead.yaml` format and the file generator.
The CLI and the website run the same code, so they cannot disagree. The generator is pure: it
turns a setup into files, with no disk or network access, which is why the website can preview
exactly what the CLI will write.

## Decisions worth knowing

- **One agent per setup.** A broken update takes down one agent. Run several setups side by side.
- **Compose is the only output.** Coolify is a small variation of the same file, plus an adapter
  in the CLI.
- **Your changes go in `compose.override.yaml`.** Docker Compose merges it by itself, and
  rigstead never touches it.
- **Secrets stay in `.env`.** They are generated on your computer, never overwritten, and never
  appear on the website.
