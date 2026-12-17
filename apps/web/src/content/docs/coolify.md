---
title: Coolify
description: Running a rigstead agent on your Coolify server.
---

With the Coolify target, your agent runs on your server and Coolify routes to it by domain, so a
setup has a domain and no port.

## From your computer

Set two environment variables, then run rigstead as usual:

```sh
export COOLIFY_URL=https://coolify.example.com
export COOLIFY_TOKEN=your-token
rigstead up
```

Create the token in Coolify under Keys & Tokens, with the read, read:sensitive, write and deploy
permissions. If you don't set the variables, `up` asks for both and saves the token in `.env`, which
git ignores.

`up` asks which server and project to use, creates the service, sends the keys from your `.env`, and
waits until the agent is healthy. Run it again after a change to update the same service. Coolify
generates the OpenCode password itself.

## By hand in Coolify

Create a Docker Compose Empty service, paste the generated `compose.yaml`, and fill in the values
it asks for. rigstead generates the same file for the website download and for the create command,
including the file content Coolify needs for Hermes.

## Watch out

- Hermes on Coolify needs a sign-in step in the service terminal before its Webapp opens. See
  [Hermes](/hermes/).
- Coolify's API can't run commands in a container, so `rigstead setup` and the backup before an
  update tell you what to run in the service's Terminal in Coolify.
- If you change the domain of a Hermes setup, run `hermes webapp register --public-url` again with the
  new address.
- Values in `.env` are sent to Coolify as written, so write keys out in full instead of referring to
  another one with `${NAME}`.
- A domain only applies to Coolify. A local Docker setup uses a port on this computer instead.
