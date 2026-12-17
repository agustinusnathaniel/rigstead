/** Runs a setup as a service on the user's own Coolify. */
import { agents } from "@rigstead/core/catalog";
import { generateProject, type EnvironmentEntry } from "@rigstead/core/generate";
import { publicUrl } from "@rigstead/core/setup";
import { Duration, Effect } from "effect";
import {
  createService,
  listEnvironments,
  listProjects,
  listServers,
  serviceLogs,
  serviceStatus,
  setEnvironment,
  startService,
  stopService,
  updateService,
  type CoolifyConnection,
  type CoolifyService,
  type NamedItem,
} from "#coolify.ts";
import { Cancelled, UserError } from "#errors.ts";
import { readEnvironment, saveSetup, storeValue, type Project } from "#project.ts";
import type { TargetAdapter } from "#target.ts";
import { Terminal } from "#terminal.ts";

const secondsBetweenChecks = 5;
const maximumChecks = 180;

const tokenEntry: EnvironmentEntry = {
  name: "COOLIFY_TOKEN",
  description: "Coolify API token, only used by rigstead on this computer",
  value: { kind: "ask" },
};

const findToken = (project: Project) =>
  Effect.gen(function* () {
    const known =
      process.env.COOLIFY_TOKEN || (yield* readEnvironment(project)).get(tokenEntry.name) || "";
    if (known !== "") return known;
    const terminal = yield* Terminal;
    const token = (yield* terminal.secret(
      "Coolify API token (Coolify: Keys & Tokens, API tokens). It's saved in .env, which git ignores",
    )).trim();
    if (token === "") return yield* new UserError({ message: "Coolify needs an API token." });
    yield* storeValue(project, tokenEntry, token);
    return token;
  });

const connect = (project: Project) =>
  Effect.gen(function* () {
    const terminal = yield* Terminal;
    const address =
      project.setup.coolify?.url ??
      (process.env.COOLIFY_URL ||
        (yield* terminal.text({
          message: "Coolify address",
          placeholder: "https://coolify.example.com",
        })));
    if (!URL.canParse(address) || !/^https?:$/.test(new URL(address).protocol)) {
      return yield* new UserError({
        message: `"${address}" isn't a web address. Use something like https://coolify.example.com.`,
      });
    }
    const connection: CoolifyConnection = {
      url: new URL(address).origin,
      token: yield* findToken(project),
    };
    return connection;
  });

/** The connection and service of a setup that was deployed before. */
const deployed = (project: Project) =>
  Effect.gen(function* () {
    const service = project.setup.coolify?.service;
    if (service === undefined) {
      return yield* new UserError({
        message: 'It isn\'t on Coolify yet. Run "rigstead up" first.',
      });
    }
    return { connection: yield* connect(project), service };
  });

const pick = (what: string, items: ReadonlyArray<NamedItem>) =>
  Effect.gen(function* () {
    const [first, ...others] = items;
    if (first === undefined) {
      return yield* new UserError({ message: `Coolify has no ${what} yet. Add one there first.` });
    }
    if (others.length === 0) return first.id;
    const terminal = yield* Terminal;
    return yield* terminal.select(
      `Which ${what}?`,
      items.map((item) => ({ value: item.id, label: item.name })),
    );
  });

function serviceOf({ setup }: Project): CoolifyService {
  const compose = generateProject(setup).find((file) => file.path === "compose.yaml");
  if (compose === undefined || setup.domain === undefined) {
    throw new Error("a Coolify setup always has a domain and a compose file");
  }
  return {
    name: setup.name,
    compose: compose.content,
    domain: setup.domain,
    container: setup.agent,
    port: agents[setup.agent].port,
  };
}

const create = (project: Project, connection: CoolifyConnection) =>
  Effect.gen(function* () {
    const server = yield* pick("server", yield* listServers(connection));
    const chosenProject = yield* pick("project", yield* listProjects(connection));
    const environment = yield* pick(
      "environment",
      yield* listEnvironments(connection, chosenProject),
    );
    const place = { server, project: chosenProject, environment };
    const service = yield* createService(connection, place, serviceOf(project));
    const coolify = { url: connection.url, service };
    yield* saveSetup({ ...project, setup: { ...project.setup, coolify } });
    return service;
  });

/** Coolify refuses to deploy while a key is empty, so say so before changing anything there. */
const requiredValues = (project: Project) =>
  Effect.gen(function* () {
    const stored = yield* readEnvironment(project);
    const values = new Map((project.setup.keys ?? []).map((key) => [key, stored.get(key) ?? ""]));
    const empty = [...values].filter(([, value]) => value === "").map(([key]) => key);
    if (empty.length > 0) {
      return yield* new UserError({
        message: `Fill in ${empty.join(", ")} in .env, or drop it with "rigstead remove".`,
      });
    }
    return values;
  });

const waitUntilHealthy = (connection: CoolifyConnection, service: string) =>
  Effect.gen(function* () {
    let status = "unknown";
    for (let check = 0; check < maximumChecks; check += 1) {
      yield* Effect.sleep(Duration.seconds(secondsBetweenChecks));
      status = yield* serviceStatus(connection, service);
      if (status.startsWith("running:healthy")) return;
    }
    return yield* new UserError({
      message: `Coolify still reports "${status}". Open the service in Coolify to see its deployment log.`,
    });
  });

const hermesSteps = (project: Project): Array<string> => [
  "hermes setup",
  "hermes auth add nous",
  `hermes webapp register --public-url ${publicUrl(project.setup)}`,
  "hermes gateway restart",
];

const terminalSteps = (project: Project): string => {
  const steps =
    project.setup.agent === "hermes"
      ? hermesSteps(project)
      : [agents.opencode.setupCommand.join(" ")];
  return `Open the service's Terminal in Coolify and run:\n\n${steps.map((step) => `  ${step}`).join("\n")}`;
};

const signInHint = (project: Project): string =>
  project.setup.agent === "hermes"
    ? `It stays closed until it has a sign-in. ${terminalSteps(project)}`
    : "Sign in as opencode with SERVICE_PASSWORD_64_OPENCODE, shown under the service's environment variables in Coolify.";

const status = (project: Project) =>
  project.setup.coolify === undefined
    ? Effect.succeed("not on Coolify yet")
    : deployed(project).pipe(
        Effect.flatMap(({ connection, service }) => serviceStatus(connection, service)),
      );

export const coolifyTarget: TargetAdapter = {
  up: (project) =>
    Effect.gen(function* () {
      const terminal = yield* Terminal;
      const values = yield* requiredValues(project);
      const connection = yield* connect(project);
      const existing = project.setup.coolify?.service;
      if (existing !== undefined) yield* updateService(connection, existing, serviceOf(project));
      const service = existing ?? (yield* create(project, connection));
      yield* setEnvironment(connection, service, values);
      yield* startService(connection, service);
      yield* terminal.say("Coolify is deploying it. This can take a few minutes.");
      yield* waitUntilHealthy(connection, service);
      const name = agents[project.setup.agent].name;
      yield* terminal.say(
        `${name} is running at ${publicUrl(project.setup)}\n${signInHint(project)}`,
      );
    }),
  isRunning: (project) =>
    status(project).pipe(Effect.map((current) => current.startsWith("running"))),
  setUpAgent: (project) =>
    Effect.gen(function* () {
      const terminal = yield* Terminal;
      yield* terminal.say(terminalSteps(project));
    }),
  // Coolify's API can't run commands in a container, so the backup is up to the user.
  backUp: (project) =>
    Effect.gen(function* () {
      const command = agents[project.setup.agent].backupCommand;
      if (command === undefined || project.setup.coolify === undefined) return;
      const terminal = yield* Terminal;
      yield* terminal.warn(
        `To back up first, run this in the service's Terminal in Coolify while it's running:\n\n  ${command.join(" ")}`,
      );
      if (!terminal.interactive) return;
      if (!(yield* terminal.confirm("Continue with the update?"))) return yield* new Cancelled();
    }),
  down: (project) =>
    deployed(project).pipe(
      Effect.flatMap(({ connection, service }) => stopService(connection, service)),
    ),
  status,
  logs: (project, follow) =>
    Effect.gen(function* () {
      const { connection, service } = yield* deployed(project);
      const output = yield* serviceLogs(connection, service, project.setup.agent);
      yield* Effect.sync(() => process.stdout.write(`${output.trimEnd()}\n`));
      const terminal = yield* Terminal;
      if (follow) yield* terminal.warn("Coolify's API can't follow logs, so these are the latest.");
    }),
};
