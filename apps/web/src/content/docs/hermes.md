---
title: Hermes
description: Signing in to the Hermes Webapp, and setting up Telegram and memory with Hermes' own commands.
---

rigstead puts Hermes in a project and runs it. Everything inside Hermes is set with Hermes' own
commands, through `rigstead setup` or inside the container.

## Signing in to the Webapp

On this computer, sign in as `admin` with the `HERMES_DASHBOARD_BASIC_AUTH_PASSWORD` value from
`.env` in your project folder. rigstead generates that password on your computer the first time
you run `rigstead up`. It never appears on the website, which only handles key names.

On Coolify the Webapp stays closed until it has a sign-in. Open the service's terminal in Coolify
and run:

```sh
hermes auth add nous
hermes webapp register --public-url https://hermes.example.com
hermes gateway restart
```

## Setup wizard, Telegram and memory

Run the agent's own wizard inside the container:

```sh
rigstead setup
```

That opens `hermes setup`, which covers the model, Telegram and other channels, then restarts Hermes.
To run any other Hermes command, use Docker Compose from the project folder. For only the channels:

```sh
docker compose exec hermes hermes gateway setup
```

For memory with Mnemosyne, install the plugin with Hermes, then select it:

```sh
docker compose exec hermes hermes plugins install mnemosyne --yes-deps --enable
docker compose exec hermes hermes config set memory.provider mnemosyne
docker compose restart
docker compose exec hermes hermes memory status
```

A new provider, channel or plugin in Hermes works here as soon as Hermes ships it, because
rigstead does not model anything inside the agent.
