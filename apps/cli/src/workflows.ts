/** What each command does, independent of where the setup runs. */
import { agents } from "@rigstead/core/catalog";
import { environmentOf } from "@rigstead/core/generate";
import { decodeSetup, isKeyName, publicUrl, type Setup } from "@rigstead/core/setup";
import { createTwoFilesPatch } from "diff";
import { Effect, Result } from "effect";
import { Cancelled, UserError } from "#errors.ts";
import {
  applyChanges,
  completeEnvironment,
  forgetValue,
  pendingChanges,
  readEnvironment,
  saveSetup,
  storeValue,
  type FileChange,
  type Project,
} from "#project.ts";
import { latestRelease } from "#releases.ts";
import type { TargetAdapter } from "#target.ts";
import { Terminal } from "#terminal.ts";
import { coolifyTarget } from "#coolify-target.ts";
import { dockerTarget } from "#docker.ts";

const adapters: Readonly<Record<Setup["target"], TargetAdapter>> = {
  docker: dockerTarget,
  coolify: coolifyTarget,
};

const adapterFor = ({ setup }: Project): TargetAdapter => adapters[setup.target];

// jsdiff starts every patch with an "Index:" line and a ruler.
const patchPreambleLines = 2;

const showChange = ({ path, before, after }: FileChange): string =>
  after === undefined
    ? `${path} will be removed`
    : createTwoFilesPatch(path, path, before, after, "now", "new", { context: 2 })
        .split("\n")
        .slice(patchPreambleLines)
        .join("\n");

const agree = (question: string, yes: boolean) =>
  Effect.gen(function* () {
    if (yes) return;
    const terminal = yield* Terminal;
    if (!terminal.interactive) {
      return yield* new UserError({
        message: "Check the changes above, then add --yes to accept them.",
      });
    }
    if (!(yield* terminal.confirm(question))) return yield* new Cancelled();
  });

const review = (changes: ReadonlyArray<FileChange>, question: string, yes: boolean) =>
  Effect.gen(function* () {
    const terminal = yield* Terminal;
    for (const change of changes) yield* terminal.say(showChange(change));
    yield* agree(question, yes);
  });

const askForMissingKeys = (project: Project) =>
  Effect.gen(function* () {
    const terminal = yield* Terminal;
    const values = yield* readEnvironment(project);
    const missing = environmentOf(project.setup).filter((entry) => !values.get(entry.name));
    if (missing.length === 0) return;
    if (!terminal.interactive) {
      const names = missing.map((entry) => entry.name).join(", ");
      return yield* terminal.warn(`Still empty in .env: ${names}`);
    }
    for (const entry of missing) {
      const value = yield* terminal.secret(
        `${entry.description} (${entry.name}), or press Enter to leave it empty`,
      );
      if (value !== "") yield* storeValue(project, entry, value.trim());
    }
  });

const start = (project: Project) =>
  Effect.gen(function* () {
    const adapter = adapterFor(project);
    yield* completeEnvironment(project);
    yield* askForMissingKeys(project);
    yield* adapter.up(project);
  });

export const up = (project: Project, options: { readonly yes: boolean }) =>
  Effect.gen(function* () {
    const changes = yield* pendingChanges(project);
    if (changes.length > 0) {
      const question = "These files no longer match rigstead.yaml. Replace them?";
      yield* review(changes, question, options.yes);
      yield* applyChanges(project, changes);
    }
    yield* start(project);
  });

/** Shows what new choices would change, then saves and restarts if it was running. */
const change = (project: Project, setup: Setup, options: { readonly yes: boolean }) =>
  Effect.gen(function* () {
    const decoded = decodeSetup(setup);
    if (Result.isFailure(decoded)) return yield* new UserError({ message: decoded.failure });
    const next: Project = { ...project, setup: decoded.success };
    const adapter = adapterFor(next);
    const running = yield* adapter.isRunning(project);
    const changes = yield* pendingChanges(next);
    const question = running
      ? `Make these changes and restart ${setup.name}?`
      : "Make these changes?";
    if (changes.length > 0) yield* review(changes, question, options.yes);
    if (setup.release !== project.setup.release) yield* adapter.backUp(project);
    yield* saveSetup(next);
    yield* applyChanges(next, changes);
    return { next, running };
  });

export const add = (project: Project, items: ReadonlyArray<string>, options: { yes: boolean }) =>
  Effect.gen(function* () {
    const { setup } = project;
    const tools = [
      ...new Set([...(setup.tools ?? []), ...items.filter((item) => !isKeyName(item))]),
    ];
    const keys = [...new Set([...(setup.keys ?? []), ...items.filter(isKeyName)])];
    const { next, running } = yield* change(project, { ...setup, tools, keys }, options);
    if (running) yield* start(next);
  });

export const remove = (project: Project, items: ReadonlyArray<string>, options: { yes: boolean }) =>
  Effect.gen(function* () {
    const { setup } = project;
    const present = [...(setup.tools ?? []), ...(setup.keys ?? [])];
    const absent = items.filter((item) => !present.includes(item));
    if (absent.length > 0) {
      return yield* new UserError({ message: `Not in this setup: ${absent.join(", ")}.` });
    }
    const terminal = yield* Terminal;
    const removedKeys = items.filter(isKeyName);
    if (removedKeys.length > 0) {
      const elsewhere = setup.target === "coolify" ? ". Delete it in Coolify too" : "";
      yield* terminal.warn(
        `This also deletes the value in .env for: ${removedKeys.join(", ")}${elsewhere}`,
      );
    }
    const tools = setup.tools?.filter((tool) => !items.includes(tool));
    const keys = setup.keys?.filter((key) => !items.includes(key));
    const { next, running } = yield* change(project, { ...setup, tools, keys }, options);
    for (const key of removedKeys) yield* forgetValue(next, key);
    if (running) yield* start(next);
  });

export const update = (project: Project, options: { yes: boolean; to: string | undefined }) =>
  Effect.gen(function* () {
    const terminal = yield* Terminal;
    const { setup } = project;
    const name = agents[setup.agent].name;
    const release = options.to ?? (yield* latestRelease(setup.agent));
    if (release === setup.release) {
      return yield* terminal.say(`${name} is already on ${release}.`);
    }
    const { next, running } = yield* change(project, { ...setup, release }, options);
    if (!running)
      return yield* terminal.say(`Set to ${name} ${release}. Start it with "rigstead up".`);
    yield* start(next).pipe(
      Effect.catchTag("UserError", (error) =>
        Effect.fail(
          new UserError({
            message: `${error.message}\nTo go back, run: rigstead update --to ${setup.release}`,
          }),
        ),
      ),
    );
  });

export const setUpAgent = (project: Project) => adapterFor(project).setUpAgent(project);

export const down = (project: Project) =>
  Effect.gen(function* () {
    const terminal = yield* Terminal;
    yield* adapterFor(project).down(project);
    yield* terminal.say('Stopped. Your data is kept; "rigstead up" starts it again.');
  });

export const status = (project: Project) =>
  Effect.gen(function* () {
    const terminal = yield* Terminal;
    const { setup } = project;
    const state = yield* adapterFor(project).status(project);
    yield* terminal.say(
      `${setup.name}: ${state}\n${agents[setup.agent].name} ${setup.release} on ${setup.target}, ${publicUrl(setup)}`,
    );
  });

export const logs = (project: Project, follow: boolean) =>
  adapterFor(project).logs(project, follow);
