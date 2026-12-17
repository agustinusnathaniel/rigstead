import { resolve } from "node:path";
import { defineCommand, runMain, type ArgsDef } from "citty";
import { Effect } from "effect";
import packageJson from "../package.json" with { type: "json" };
import { create } from "#create.ts";
import { UserError, type Cancelled } from "#errors.ts";
import { readProject, type Project } from "#project.ts";
import { Terminal, TerminalLayer } from "#terminal.ts";
import * as workflows from "#workflows.ts";

const cancelledExitCode = 130;

type Workflow = Effect.Effect<void, UserError | Cancelled, Terminal>;

const execute = (workflow: Workflow): Promise<void> =>
  workflow.pipe(
    Effect.catchTags({
      UserError: (error) =>
        Effect.sync(() => {
          process.stderr.write(`${error.message}\n`);
          process.exitCode = 1;
        }),
      Cancelled: () =>
        Effect.sync(() => {
          process.stderr.write("Cancelled. Nothing was changed after this point.\n");
          process.exitCode = cancelledExitCode;
        }),
    }),
    Effect.provide(TerminalLayer),
    Effect.runPromise,
  );

const directory = {
  dir: { type: "string", description: "Folder of the setup", default: "." },
} as const satisfies ArgsDef;
const agreement = {
  yes: { type: "boolean", alias: "y", description: "Accept changes without asking" },
} as const satisfies ArgsDef;

/** Citty accepts unknown options silently, which would hide typos. */
function checkOptions(args: Record<string, unknown>, known: ArgsDef, words: number): Workflow {
  const camel = (name: string) =>
    name.replaceAll(/-(\w)/g, (_, letter: string) => letter.toUpperCase());
  const names = Object.entries(known).flatMap(([name, definition]) => [
    name,
    camel(name),
    ...("alias" in definition ? [definition.alias ?? []].flat() : []),
  ]);
  const unknown = Object.keys(args).find((name) => name !== "_" && !names.includes(name));
  if (unknown !== undefined) {
    return Effect.fail(new UserError({ message: `Unknown option: --${unknown}. See --help.` }));
  }
  const extra = (args._ as Array<string>)[words];
  return extra === undefined
    ? Effect.void
    : Effect.fail(new UserError({ message: `Unexpected "${extra}". See --help.` }));
}

const inProject = (dir: string, run: (project: Project) => Workflow): Workflow =>
  readProject(resolve(dir)).pipe(Effect.flatMap(run));

const createArgs = {
  name: { type: "positional", required: false, description: "Name of the setup and its folder" },
  agent: { type: "string", description: "hermes or opencode" },
  target: { type: "string", description: "docker or coolify" },
  release: { type: "string", description: "Agent release, instead of the tested one" },
  port: { type: "string", description: "Port on this computer" },
  domain: { type: "string", description: "Domain, for Coolify" },
  tools: { type: "string", description: "Tool packs, separated by commas" },
  keys: { type: "string", description: "Names of keys to pass to the agent, separated by commas" },
  dir: { type: "string", description: "Where to make the folder", default: "." },
  ...agreement,
} as const satisfies ArgsDef;

const itemArgs = {
  items: { type: "positional", required: true, description: "Tool packs or key names" },
  ...directory,
  ...agreement,
} as const satisfies ArgsDef;
const updateArgs = {
  to: { type: "string", description: "A specific release" },
  ...directory,
  ...agreement,
} as const satisfies ArgsDef;
const upArgs = { ...directory, ...agreement };
const logArgs = {
  follow: { type: "boolean", alias: "f", description: "Keep showing new lines" },
  ...directory,
} as const satisfies ArgsDef;

const simple = (description: string, run: (project: Project) => Workflow) =>
  defineCommand({
    meta: { description },
    args: directory,
    run: ({ args }) =>
      execute(checkOptions(args, directory, 0).pipe(Effect.andThen(inProject(args.dir, run)))),
  });

const itemCommand = (
  description: string,
  run: (project: Project, items: Array<string>, options: { yes: boolean }) => Workflow,
) =>
  defineCommand({
    meta: { description },
    args: itemArgs,
    run: ({ args }) =>
      execute(
        checkOptions(args, itemArgs, Infinity).pipe(
          Effect.andThen(
            inProject(args.dir, (project) => run(project, args._, { yes: args.yes === true })),
          ),
        ),
      ),
  });

const main = defineCommand({
  meta: {
    name: "rigstead",
    version: packageJson.version,
    description: "A home for your self-hosted agents",
  },
  subCommands: {
    create: defineCommand({
      meta: { description: "Make a new setup" },
      args: createArgs,
      run: ({ args }) =>
        execute(
          checkOptions(args, createArgs, 1).pipe(
            Effect.andThen(create({ ...args, directory: args.dir, yes: args.yes === true })),
          ),
        ),
    }),
    up: defineCommand({
      meta: { description: "Start it, or apply changes to rigstead.yaml" },
      args: upArgs,
      run: ({ args }) =>
        execute(
          checkOptions(args, upArgs, 0).pipe(
            Effect.andThen(
              inProject(args.dir, (project) => workflows.up(project, { yes: args.yes === true })),
            ),
          ),
        ),
    }),
    setup: simple("Open the agent's own setup", workflows.setUpAgent),
    status: simple("Show whether it is running", workflows.status),
    logs: defineCommand({
      meta: { description: "Show what the agent printed" },
      args: logArgs,
      run: ({ args }) =>
        execute(
          checkOptions(args, logArgs, 0).pipe(
            Effect.andThen(
              inProject(args.dir, (project) => workflows.logs(project, args.follow === true)),
            ),
          ),
        ),
    }),
    add: itemCommand("Add tool packs or keys", workflows.add),
    remove: itemCommand("Remove tool packs or keys", workflows.remove),
    update: defineCommand({
      meta: { description: "Move to a newer release of the agent" },
      args: updateArgs,
      run: ({ args }) =>
        execute(
          checkOptions(args, updateArgs, 0).pipe(
            Effect.andThen(
              inProject(args.dir, (project) =>
                workflows.update(project, { yes: args.yes === true, to: args.to }),
              ),
            ),
          ),
        ),
    }),
    down: simple("Stop it and keep its data", workflows.down),
  },
});

await runMain(main);
