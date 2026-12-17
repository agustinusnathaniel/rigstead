# Design

rigstead gives a self-hosted agent a home: it creates the project, runs it, keeps it updated and can put it on a server.

## The boundary

rigstead owns everything outside the agent. The agent's own CLI owns everything inside.

| Outside: rigstead                  | Inside: `hermes`, `opencode`                     |
| ---------------------------------- | ------------------------------------------------ |
| Pinned image and extra tools       | Providers, models and logins                     |
| Volumes, port, health check        | Chat channels                                    |
| Sign-in password on your computer  | Memory and plugins                               |
| Deploying to Coolify               | Sign-in with Nous Portal                         |
| Updating, starting, stopping, logs | Diagnosis and backups, which rigstead only calls |

A new provider or channel in Hermes therefore works on the day it ships, with no change here.

## One catalog, one generator

`packages/core` holds the catalog, the `rigstead.yaml` format and `generateProject(setup)`, which returns files. It has no access to disk or network, so the CLI and the website run the same code and can't disagree.

## Decisions

- **One agent per setup.** A broken update takes down one agent. Run several setups side by side.
- **Compose is the only output.** A target such as Coolify is a small variation of the same file plus an adapter in the CLI. Podman and Dokploy would be added the same way.
- **Hermes settings are pinned through `/etc/hermes`.** Hermes reads that directory as settings owned by the deployment. rigstead pins only the Webapp address there and never edits the user's own Hermes config.
- **The Hermes Webapp, not the old dashboard.** Hermes is removing the dashboard on port 9119.
- **OpenCode needs tool packs.** Its official image has no git, Node.js or shell utilities. Hermes ships its own tools.
- **Secrets stay in `.env`.** They are generated on your computer, never overwritten, and never appear on the website.
- **Your changes go in `compose.override.yaml`.** Docker Compose merges it by itself, and rigstead never touches it.
- **Local ports are only open to your own computer.**

## Not included yet

OpenClaw, Pi, Flue, Podman, Dokploy, and running without Docker. PostgreSQL and Redis will come with the first part that needs them.
