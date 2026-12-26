---
title: Quickstart
description: Set up a self-hosted agent with rigstead, on this computer or on Coolify.
---

You need Node.js 24.16 or newer, and Docker if the agent runs on this computer. rigstead is an early
version, and Coolify support hasn't been tested on a real server yet.

## On this computer

1. Pick your agent and Docker in the [setup chooser](/). Open **Project settings** to change
   the folder name or port, add key names or choose extra tools for OpenCode. You can inspect
   the generated files before copying the command or downloading the zip.

   Or write the create command yourself:

   ```sh
   npx rigstead@latest create my-agent --agent hermes --target docker
   ```

   This makes a folder named after the setup, with a `rigstead.yaml` and the files generated
   from it.

2. Install rigstead, then start the agent from its new folder:

   ```sh
   npm install --global rigstead
   cd my-agent
   rigstead up
   ```

   `up` waits until the agent is healthy, then prints the address to open and where to find the
   sign-in password (in `.env` in the project folder).

3. Open the address, sign in, and run `rigstead setup` to open the agent's own setup wizard
   inside the container.

## On Coolify

Choose Coolify in the chooser and give your agent a domain. Then set `COOLIFY_URL` and
`COOLIFY_TOKEN` on your computer and run `rigstead up`, or paste the generated `compose.yaml`
into a Docker Compose Empty service in Coolify. See [Coolify](/coolify/).

## Next

- [Hermes](/hermes/) for the Webapp, Telegram and memory.
- [OpenCode](/opencode/) for tool packs and keys.
- [Commands](/commands/) for everything else, including updates.
