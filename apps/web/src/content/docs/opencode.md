---
title: OpenCode
description: Tool packs and keys for OpenCode, and signing in to its web app.
---

OpenCode's official image has no git, Node.js or shell utilities, so rigstead can add tool packs
to it. Hermes ships its own tools and needs none.

## Tool packs

Pick the packs you want in the chooser, or add them later with `rigstead add`. The catalog offers
git and GitHub, shell utilities, Node.js, Python and Claude Code. Packs are added to the image
rigstead builds for your project, and rigstead never touches your own
`compose.override.yaml`.

## Keys

Keys are environment variable names, for example `OPENAI_API_KEY`. You fill in the real values in
`.env` on your computer, never on the website. On Coolify, `rigstead up` sends them to your service.

`OPENCODE_API_KEY` works for both OpenCode Go and OpenCode Zen, so one key name covers both.

## Signing in and setup

Sign in to the web app as `opencode`. On this computer the password is `OPENCODE_PASSWORD` in
`.env`. On Coolify it is the `SERVICE_PASSWORD_64_OPENCODE` value shown in Coolify.

Run `rigstead setup` to open OpenCode's own sign-in (`opencode auth login`) inside the container.
