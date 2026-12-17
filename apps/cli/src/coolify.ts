/** The parts of Coolify's API that rigstead uses. */
import { Effect, Schema } from "effect";
import { UserError } from "#errors.ts";

export interface CoolifyConnection {
  readonly url: string;
  readonly token: string;
  readonly timeoutMs?: number;
}

export interface CoolifyPlace {
  readonly server: string;
  readonly project: string;
  readonly environment: string;
}

export interface NamedItem {
  readonly id: string;
  readonly name: string;
}

export interface CoolifyService {
  readonly name: string;
  readonly compose: string;
  readonly domain: string;
  /** Compose service and container port the domain leads to. */
  readonly container: string;
  readonly port: number;
}

const defaultTimeoutMs = 30_000;

const NamedItems = Schema.Array(Schema.Struct({ uuid: Schema.String, name: Schema.String }));
const CreatedService = Schema.Struct({ uuid: Schema.String });
const ServiceDetails = Schema.Struct({ status: Schema.optional(Schema.String) });
const ServiceLogs = Schema.Struct({ logs: Schema.optional(Schema.String) });
const Problem = Schema.Struct({
  message: Schema.optional(Schema.String),
  errors: Schema.optional(Schema.Unknown),
});

interface Request {
  readonly method: "GET" | "POST" | "PATCH";
  readonly path: string;
  readonly body?: unknown;
}

interface Answer {
  readonly status: number;
  readonly body: unknown;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function send(connection: CoolifyConnection, request: Request): Effect.Effect<Answer, UserError> {
  const { origin } = new URL(connection.url);
  const { method, path, body } = request;
  return Effect.tryPromise({
    try: async () => {
      const response = await fetch(`${origin}/api/v1${path}`, {
        method,
        headers: {
          Accept: "application/json",
          Authorization: `Bearer ${connection.token}`,
          ...(body !== undefined && { "Content-Type": "application/json" }),
        },
        signal: AbortSignal.timeout(connection.timeoutMs ?? defaultTimeoutMs),
        ...(body !== undefined && { body: JSON.stringify(body) }),
      });
      return { status: response.status, body: parseJson(await response.text()) };
    },
    catch: (cause) =>
      new UserError({
        message:
          cause instanceof Error && cause.name === "TimeoutError"
            ? `Coolify at ${origin} took too long to answer. Try again.`
            : `Couldn't reach Coolify at ${origin}. Check the address and that Coolify is running.`,
      }),
  });
}

function explain({ status, body }: Answer): string {
  if (status === 401) return "Coolify didn't accept the token. Check COOLIFY_TOKEN.";
  if (status === 403) {
    return "The Coolify token isn't allowed to do this. It needs the read, read:sensitive, write and deploy permissions.";
  }
  if (status === 404) {
    return "Coolify couldn't find this service. If you deleted it there, remove the coolify section from rigstead.yaml and run rigstead up again.";
  }
  const problem = Schema.is(Problem)(body) ? body : {};
  const details = problem.errors === undefined ? "" : ` ${JSON.stringify(problem.errors)}`;
  return `Coolify answered ${status}: ${problem.message ?? "no explanation"}${details}`;
}

const request = (connection: CoolifyConnection, details: Request) =>
  send(connection, details).pipe(
    Effect.flatMap((answer) =>
      answer.status >= 200 && answer.status < 300
        ? Effect.succeed(answer.body)
        : Effect.fail(new UserError({ message: explain(answer) })),
    ),
  );

function read<S extends Schema.ConstraintDecoder<unknown>>(
  connection: CoolifyConnection,
  details: Request,
  schema: S,
): Effect.Effect<S["Type"], UserError> {
  return request(connection, details).pipe(
    Effect.flatMap((body) =>
      Schema.decodeUnknownEffect(schema)(body).pipe(
        Effect.mapError(
          () =>
            new UserError({
              message: `Coolify's answer to ${details.path} wasn't what rigstead expects. Is Coolify up to date?`,
            }),
        ),
      ),
    ),
  );
}

const list = (
  connection: CoolifyConnection,
  path: string,
): Effect.Effect<Array<NamedItem>, UserError> =>
  read(connection, { method: "GET", path }, NamedItems).pipe(
    Effect.map((items) => items.map(({ uuid, name }) => ({ id: uuid, name }))),
  );

export const listServers = (connection: CoolifyConnection) => list(connection, "/servers");
export const listProjects = (connection: CoolifyConnection) => list(connection, "/projects");
export const listEnvironments = (connection: CoolifyConnection, project: string) =>
  list(connection, `/projects/${project}/environments`);

const serviceBody = ({ name, compose, domain, container, port }: CoolifyService) => ({
  name,
  docker_compose_raw: Buffer.from(compose, "utf8").toString("base64"),
  // The port is the container's. Visitors still use the plain https address.
  urls: [{ name: container, url: `https://${domain}:${port}` }],
});

/** Creates the service without starting it, so its keys can be filled in first. */
export const createService = (
  connection: CoolifyConnection,
  place: CoolifyPlace,
  service: CoolifyService,
): Effect.Effect<string, UserError> =>
  read(
    connection,
    {
      method: "POST",
      path: "/services",
      body: {
        ...serviceBody(service),
        server_uuid: place.server,
        project_uuid: place.project,
        environment_uuid: place.environment,
        instant_deploy: false,
      },
    },
    CreatedService,
  ).pipe(Effect.map(({ uuid }) => uuid));

export const updateService = (
  connection: CoolifyConnection,
  id: string,
  service: CoolifyService,
): Effect.Effect<void, UserError> =>
  request(connection, {
    method: "PATCH",
    path: `/services/${id}`,
    body: serviceBody(service),
  }).pipe(Effect.asVoid);

export const setEnvironment = (
  connection: CoolifyConnection,
  id: string,
  values: ReadonlyMap<string, string>,
): Effect.Effect<void, UserError> =>
  values.size === 0
    ? Effect.void
    : request(connection, {
        method: "PATCH",
        path: `/services/${id}/envs/bulk`,
        body: { data: [...values].map(([key, value]) => ({ key, value, is_literal: true })) },
      }).pipe(Effect.asVoid);

const alreadyRunning = /already running/i;
const alreadyStopped = /already stopped/i;

export const startService = (
  connection: CoolifyConnection,
  id: string,
): Effect.Effect<void, UserError> =>
  request(connection, { method: "POST", path: `/services/${id}/start` }).pipe(
    Effect.catchTag("UserError", (error) =>
      alreadyRunning.test(error.message)
        ? request(connection, { method: "POST", path: `/services/${id}/restart?latest=true` })
        : Effect.fail(error),
    ),
    Effect.asVoid,
  );

export const stopService = (
  connection: CoolifyConnection,
  id: string,
): Effect.Effect<void, UserError> =>
  request(connection, { method: "POST", path: `/services/${id}/stop` }).pipe(
    Effect.catchTag("UserError", (error) =>
      alreadyStopped.test(error.message) ? Effect.void : Effect.fail(error),
    ),
    Effect.asVoid,
  );

/** For example "running:healthy", "starting:unhealthy" or "exited". */
export const serviceStatus = (
  connection: CoolifyConnection,
  id: string,
): Effect.Effect<string, UserError> =>
  read(connection, { method: "GET", path: `/services/${id}` }, ServiceDetails).pipe(
    Effect.map(({ status }) => status ?? "unknown"),
  );

export const serviceLogs = (
  connection: CoolifyConnection,
  id: string,
  container: string,
): Effect.Effect<string, UserError> =>
  read(
    connection,
    { method: "GET", path: `/services/${id}/logs?sub_service_name=${container}&lines=100` },
    ServiceLogs,
  ).pipe(Effect.map(({ logs }) => logs ?? ""));
