# my-code

OpenCode, set up with rigstead. Opens at http://localhost:4100.

## Start

Run `rigstead up`. Without rigstead, copy `.env.example` to `.env`, fill in every value and run
`docker compose up -d`.

## Sign in

Sign in as `opencode` with `OPENCODE_PASSWORD` from `.env`.

## Configure the agent

Providers, models and everything else inside OpenCode are set with its own command:

    opencode auth login --server http://127.0.0.1:4096

## Your data

Kept in these volumes: home, workspace. Stopping or updating keeps them;
`docker compose down --volumes` deletes them.

## Your own changes

rigstead rewrites the files it generated. Put your own changes in `compose.override.yaml`, which
Docker Compose merges by itself and rigstead never touches.
