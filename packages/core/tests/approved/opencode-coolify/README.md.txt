# my-code

OpenCode, set up with rigstead. Opens at https://code.example.com.

## Start

Run `rigstead up`, or create a Docker Compose Empty service in Coolify, paste `compose.yaml`
and fill in the values it asks for.

## Sign in

Sign in as `opencode` with the `SERVICE_PASSWORD_64_OPENCODE` value shown in Coolify.

## Configure the agent

Providers, models and everything else inside OpenCode are set with its own command:

    opencode auth login --server http://127.0.0.1:4096

## Your data

Kept in these volumes: home, workspace. Stopping or updating keeps them;
`docker compose down --volumes` deletes them.

## Your own changes

rigstead rewrites the files it generated. Put your own changes in `compose.override.yaml`, which
Docker Compose merges by itself and rigstead never touches.
