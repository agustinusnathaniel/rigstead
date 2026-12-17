# my-hermes

Hermes, set up with rigstead. Opens at http://localhost:9120.

## Start

Run `rigstead up`. Without rigstead, copy `.env.example` to `.env`, fill in every value and run
`docker compose up -d`.

## Sign in

Sign in as `admin` with `HERMES_DASHBOARD_BASIC_AUTH_PASSWORD` from `.env`.

## Configure the agent

Providers, models and everything else inside Hermes are set with its own command:

    hermes setup

## Your data

Kept in these volumes: data. Stopping or updating keeps them;
`docker compose down --volumes` deletes them.

## Your own changes

rigstead rewrites the files it generated. Put your own changes in `compose.override.yaml`, which
Docker Compose merges by itself and rigstead never touches.
