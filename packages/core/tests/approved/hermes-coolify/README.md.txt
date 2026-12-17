# my-hermes

Hermes, set up with rigstead. Opens at https://hermes.example.com.

## Start

Run `rigstead up`, or create a Docker Compose Empty service in Coolify, paste `compose.yaml`
and fill in the values it asks for.

## Sign in

The Webapp stays closed until it has a sign-in. Open the service's terminal in Coolify and run:

    hermes auth add nous
    hermes webapp register --public-url https://hermes.example.com
    hermes gateway restart

## Configure the agent

Providers, models and everything else inside Hermes are set with its own command:

    hermes setup

## Your data

Kept in these volumes: data. Stopping or updating keeps them;
`docker compose down --volumes` deletes them.

## Your own changes

rigstead rewrites the files it generated. Put your own changes in `compose.override.yaml`, which
Docker Compose merges by itself and rigstead never touches.
