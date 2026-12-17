---
title: rigstead.yaml reference
description: The fields of rigstead.yaml, the one file every other file is generated from.
---

`rigstead.yaml` records the few choices rigstead needs. Everything else is generated from it, and
the generated files say so at the top. Put your own changes in `compose.override.yaml`, which
Docker Compose merges by itself and rigstead never touches.

```yaml
version: 1
name: my-agent
agent: hermes
release: v1.0.6
target: docker
keys:
  - OPENCODE_GO_API_KEY
```

| Field     | Required | Meaning                                                                                  |
| --------- | -------- | ---------------------------------------------------------------------------------------- |
| `version` | Yes      | Setup format version. Currently `1`.                                                     |
| `name`    | Yes      | Project name. Lowercase letters, numbers and hyphens, and your folder is named after it. |
| `agent`   | Yes      | `hermes` or `opencode`. One agent per setup.                                             |
| `release` | Yes      | The agent release to pin. The catalog release is the one tested with this rigstead.      |
| `target`  | Yes      | `docker` for this computer, or `coolify` for your server.                                |
| `port`    | No       | Port on this computer. Docker only. Empty means the agent's usual port.                  |
| `domain`  | No       | Address Coolify shows the agent at. Coolify only, and required there.                    |
| `tools`   | No       | Tool pack names. Only for agents that have tool packs.                                   |
| `keys`    | No       | Key names you will fill in yourself. Names only, never values.                           |
| `coolify` | No       | Coolify settings recorded by the CLI. Coolify only.                                      |

Rules that involve more than one field: Coolify needs a domain and takes no port, a domain only
applies to Coolify, and tool packs must exist for the chosen agent. Local ports are only open to
your own computer (`127.0.0.1`).

Secrets live in `.env` next to the setup, generated on your computer and never overwritten. The
website only ever handles key names from the `keys` list.
