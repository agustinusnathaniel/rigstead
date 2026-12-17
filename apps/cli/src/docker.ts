/** Runs a setup with Docker Compose on this computer. */
import { agents } from "@rigstead/core/catalog";
import { publicUrl } from "@rigstead/core/setup";
import { Effect } from "effect";
import { UserError } from "#errors.ts";
import type { Project } from "#project.ts";
import { capture, handOver } from "#shell.ts";
import type { TargetAdapter } from "#target.ts";
import { Terminal } from "#terminal.ts";

const compose = (project: Project, args: ReadonlyArray<string>) => ({
  program: "docker",
  args: ["compose", ...args],
  cwd: project.directory,
});

const containerState = (project: Project) =>
  capture(
    compose(project, ["ps", "--all", "--format", "{{.State}} {{.Health}}", project.setup.agent]),
  ).pipe(
    Effect.map((output) => {
      const [state = "", health = ""] = output.trim().split(" ");
      return { state, health };
    }),
  );

function describeState({ state, health }: { state: string; health: string }): string {
  if (state === "") return "stopped";
  if (state !== "running") return state;
  return health === "healthy" ? "running" : `running, health: ${health || "unknown"}`;
}

const signInHint = (project: Project): string =>
  project.setup.agent === "hermes"
    ? "Sign in as admin with HERMES_DASHBOARD_BASIC_AUTH_PASSWORD from .env."
    : "Sign in as opencode with OPENCODE_PASSWORD from .env.";

const up = (project: Project) =>
  Effect.gen(function* () {
    const terminal = yield* Terminal;
    const name = agents[project.setup.agent].name;
    yield* handOver(compose(project, ["up", "--detach", "--build", "--wait"])).pipe(
      Effect.catchTag("UserError", () =>
        Effect.fail(
          new UserError({
            message: `${name} didn't start. Docker's message is above; "rigstead logs" shows what ${name} said.`,
          }),
        ),
      ),
    );
    yield* terminal.say(
      `${name} is running at ${publicUrl(project.setup)}\n${signInHint(project)}`,
    );
  });

const isRunning = (project: Project) =>
  containerState(project).pipe(Effect.map(({ state }) => state === "running"));

const inside = (project: Project, command: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    if (!(yield* isRunning(project))) {
      return yield* new UserError({ message: 'It isn\'t running. Start it with "rigstead up".' });
    }
    yield* handOver(compose(project, ["exec", project.setup.agent, ...command]));
  });

const hasData = (project: Project) =>
  capture({
    program: "docker",
    args: [
      "volume",
      "ls",
      "--quiet",
      "--filter",
      `label=com.docker.compose.project=${project.setup.name}`,
    ],
    cwd: project.directory,
  }).pipe(Effect.map((output) => output.trim() !== ""));

/** A stopped agent is backed up from a short-lived container on the same data. */
const backUp = (project: Project) =>
  Effect.gen(function* () {
    const { agent } = project.setup;
    const command = agents[agent].backupCommand;
    if (command === undefined || !(yield* hasData(project))) return;
    const terminal = yield* Terminal;
    yield* terminal.say(`Backing up ${agents[agent].name} first.`);
    const how = (yield* isRunning(project)) ? ["exec", "--no-TTY"] : ["run", "--rm", "--no-TTY"];
    yield* capture(compose(project, [...how, agent, ...command])).pipe(
      Effect.catchTag("UserError", (error) =>
        Effect.fail(
          new UserError({
            message: `The backup failed, so nothing was changed. ${error.message}\nTo go on without a backup, change the release in rigstead.yaml and run "rigstead up".`,
          }),
        ),
      ),
    );
  });

export const dockerTarget: TargetAdapter = {
  up,
  isRunning,
  setUpAgent: (project) =>
    Effect.gen(function* () {
      const agent = agents[project.setup.agent];
      yield* inside(project, agent.setupCommand);
      yield* handOver(compose(project, ["restart"]));
      yield* up(project);
    }),
  backUp,
  down: (project) => handOver(compose(project, ["down"])),
  status: (project) => containerState(project).pipe(Effect.map(describeState)),
  logs: (project, follow) =>
    handOver(compose(project, ["logs", "--tail", "100", ...(follow ? ["--follow"] : [])])),
};
