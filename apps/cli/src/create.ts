import { resolve } from "node:path";
import { agentIds, agents, targets, type AgentId, type Target } from "@rigstead/core/catalog";
import { validateSetup, type Setup } from "@rigstead/core/setup";
import { Effect } from "effect";
import { UserError } from "#errors.ts";
import { createProject, type Project } from "#project.ts";
import { Terminal } from "#terminal.ts";
import { setUpAgent, up } from "#workflows.ts";

export interface CreateOptions {
  readonly name: string | undefined;
  readonly agent: string | undefined;
  readonly target: string | undefined;
  readonly release: string | undefined;
  readonly port: string | undefined;
  readonly domain: string | undefined;
  readonly tools: string | undefined;
  readonly keys: string | undefined;
  readonly directory: string;
  readonly yes: boolean;
}

const list = (value: string | undefined): Array<string> | undefined =>
  value
    ?.split(",")
    .map((item) => item.trim())
    .filter((item) => item !== "");

const targetLabels: Readonly<Record<Target, string>> = {
  docker: "This computer, with Docker",
  coolify: "My server, with Coolify",
};

function chosen<Value extends string>(
  option: string,
  value: string,
  allowed: ReadonlyArray<Value>,
): Effect.Effect<Value, UserError> {
  const match = allowed.find((item) => item === value);
  return match === undefined
    ? Effect.fail(new UserError({ message: `--${option} must be one of: ${allowed.join(", ")}.` }))
    : Effect.succeed(match);
}

const chooseAgent = (value: string | undefined) =>
  Effect.gen(function* () {
    if (value !== undefined) return yield* chosen("agent", value, agentIds);
    const terminal = yield* Terminal;
    return yield* terminal.select(
      "Which agent?",
      agentIds.map((id) => ({ value: id, label: agents[id].name, hint: agents[id].summary })),
    );
  });

const chooseTarget = (value: string | undefined) =>
  Effect.gen(function* () {
    if (value !== undefined) return yield* chosen("target", value, targets);
    const terminal = yield* Terminal;
    if (!terminal.interactive) return "docker" as const;
    return yield* terminal.select(
      "Where should it run?",
      targets.map((id) => ({ value: id, label: targetLabels[id] })),
    );
  });

/** Optional choices are only offered to someone who started without options. */
const chooseExtras = (agent: AgentId, options: CreateOptions) =>
  Effect.gen(function* () {
    const terminal = yield* Terminal;
    const guided = terminal.interactive && options.agent === undefined;
    const { tools, keys } = agents[agent];
    return {
      tools:
        guided && options.tools === undefined && tools.length > 0
          ? yield* terminal.selectMany(
              `${agents[agent].name} comes without these tools. Add any?`,
              tools.map((pack) => ({ value: pack.id, label: pack.label, hint: pack.description })),
            )
          : list(options.tools),
      keys:
        guided && options.keys === undefined
          ? yield* terminal.selectMany(
              `Pass any keys now? You can skip this and use ${agents[agent].name}'s own setup`,
              keys.map((key) => ({ value: key.name, label: key.label, hint: key.name })),
            )
          : list(options.keys),
    };
  });

const chooseSetup = (
  options: CreateOptions,
): Effect.Effect<Setup, UserError | Effect.Error<ReturnType<typeof chooseAgent>>, Terminal> =>
  Effect.gen(function* () {
    const terminal = yield* Terminal;
    const agent = yield* chooseAgent(options.agent);
    const target = yield* chooseTarget(options.target);
    const release = options.release ?? agents[agent].release;
    const problemWith = (field: "name" | "domain") => (value: string) =>
      validateSetup({ version: 1, agent, release, target, [field]: value }).fieldErrors[field];
    const suggestedName = `my-${agent}`;
    const name =
      options.name ??
      (terminal.interactive && !options.yes
        ? yield* terminal.text({
            message: "Name this setup",
            initialValue: suggestedName,
            validate: problemWith("name"),
          })
        : suggestedName);
    const domain =
      options.domain ??
      (target === "coolify" && terminal.interactive
        ? yield* terminal.text({
            message: "Domain",
            placeholder: "agent.example.com",
            validate: problemWith("domain"),
          })
        : undefined);
    const extras = yield* chooseExtras(agent, options);
    const { setup, message } = validateSetup({
      version: 1,
      name,
      agent,
      release,
      target,
      ...(options.port !== undefined && { port: Number(options.port) }),
      ...(domain !== undefined && { domain }),
      ...extras,
    });
    if (setup === undefined) return yield* new UserError({ message: message ?? "Invalid setup." });
    return setup;
  });

export const create = (options: CreateOptions) =>
  Effect.gen(function* () {
    const terminal = yield* Terminal;
    const setup = yield* chooseSetup(options);
    const project: Project = { directory: resolve(options.directory, setup.name), setup };
    yield* createProject(project);
    yield* terminal.say(`Created ${project.directory}`);
    const startNow =
      terminal.interactive && !options.yes && (yield* terminal.confirm("Start it now?"));
    if (!startNow) {
      // npx doesn't install anything, so the next commands need it too.
      const program = process.env.npm_command === "exec" ? "npx rigstead" : "rigstead";
      return yield* terminal.say(`Next:\n  cd ${setup.name}\n  ${program} up\n  ${program} setup`);
    }
    yield* up(project, { yes: true });
    const name = agents[setup.agent].name;
    if (yield* terminal.confirm(`Set up ${name} now, with its own wizard?`))
      yield* setUpAgent(project);
  });
