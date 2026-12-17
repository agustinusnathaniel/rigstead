/** A setup's folder on disk. */
import { randomBytes, randomUUID } from "node:crypto";
import { chmod, lstat, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { environmentOf, generateProject, managedNotice } from "@rigstead/core/generate";
import type { EnvironmentEntry } from "@rigstead/core/generate";
import { parseSetup, setupFileName, type Setup } from "@rigstead/core/setup";
import { Effect, Result } from "effect";
import { parseDocument } from "yaml";
import { readValues, removeValue, setValue } from "#env-file.ts";
import { UserError } from "#errors.ts";

export interface Project {
  readonly directory: string;
  readonly setup: Setup;
}

export interface FileChange {
  readonly path: string;
  readonly before: string;
  readonly after: string | undefined;
}

const isMissing = (cause: unknown): boolean =>
  cause instanceof Error && "code" in cause && cause.code === "ENOENT";

const onDisk = <Value>(path: string, run: () => Promise<Value>): Effect.Effect<Value, UserError> =>
  Effect.tryPromise({
    try: run,
    catch: (cause) =>
      cause instanceof UserError
        ? cause
        : new UserError({
            message: `Couldn't use ${path}: ${cause instanceof Error ? cause.message : String(cause)}`,
          }),
  });

async function readIfPresent(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch (cause) {
    if (isMissing(cause)) return undefined;
    throw cause;
  }
}

async function refuseLinks(directory: string, path: string): Promise<void> {
  for (let current = path; current !== directory; current = dirname(current)) {
    const stats = await lstat(current).catch((cause: unknown) => {
      if (isMissing(cause)) return undefined;
      throw cause;
    });
    if (stats?.isSymbolicLink() === true) {
      throw new UserError({
        message: `${relative(directory, current)} is a link to somewhere else. Remove it so rigstead doesn't write outside this folder.`,
      });
    }
  }
}

/** Replaces a file in one step, so a crash never leaves half a file behind. */
async function writeSafely(directory: string, path: string, content: string, mode = 0o644) {
  const target = join(directory, path);
  await refuseLinks(directory, target);
  await mkdir(dirname(target), { recursive: true });
  const temporary = `${target}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, content, { mode });
    await rename(temporary, target);
  } catch (cause) {
    await rm(temporary, { force: true });
    throw cause;
  }
}

export const readProject = (directory: string): Effect.Effect<Project, UserError> =>
  Effect.gen(function* () {
    const text = yield* onDisk(directory, () => readIfPresent(join(directory, setupFileName)));
    if (text === undefined) {
      return yield* new UserError({
        message: `No ${setupFileName} in ${directory}. Run "rigstead create" first, or point to a setup with --dir.`,
      });
    }
    const parsed = parseSetup(text);
    if (Result.isFailure(parsed)) {
      return yield* new UserError({ message: `${setupFileName} has a problem: ${parsed.failure}` });
    }
    return { directory, setup: parsed.success };
  });

export const createProject = (project: Project): Effect.Effect<void, UserError> =>
  onDisk(project.directory, async () => {
    const existing = await readdir(project.directory).catch((cause: unknown) => {
      if (isMissing(cause)) return [];
      throw cause;
    });
    if (existing.length > 0) {
      throw new UserError({
        message: `${project.directory} already has files in it. Choose another name or an empty folder.`,
      });
    }
    await mkdir(project.directory, { recursive: true });
    for (const file of generateProject(project.setup)) {
      await writeSafely(project.directory, file.path, file.content);
    }
  });

/** What regenerating would change, ignoring the files that belong to the user. */
export const pendingChanges = (project: Project): Effect.Effect<Array<FileChange>, UserError> =>
  onDisk(project.directory, async () => {
    const files = generateProject(project.setup).filter((file) => file.owner === "rigstead");
    const changes: Array<FileChange> = [];
    for (const { path, content } of files) {
      const before = (await readIfPresent(join(project.directory, path))) ?? "";
      if (before !== content) changes.push({ path, before, after: content });
    }
    const dockerfile = await readIfPresent(join(project.directory, "Dockerfile"));
    const unused = !files.some((file) => file.path === "Dockerfile");
    if (unused && dockerfile?.startsWith(`# ${managedNotice}`) === true) {
      changes.push({ path: "Dockerfile", before: dockerfile, after: undefined });
    }
    return changes;
  });

export const applyChanges = (
  project: Project,
  changes: ReadonlyArray<FileChange>,
): Effect.Effect<void, UserError> =>
  onDisk(project.directory, async () => {
    for (const { path, after } of changes) {
      if (after === undefined) await rm(join(project.directory, path));
      else await writeSafely(project.directory, path, after);
    }
  });

/** Saves new choices in rigstead.yaml and keeps the user's comments. */
export const saveSetup = ({ directory, setup }: Project): Effect.Effect<void, UserError> =>
  onDisk(directory, async () => {
    const document = parseDocument(await readFile(join(directory, setupFileName), "utf8"));
    for (const field of ["release", "tools", "keys", "coolify"] as const) {
      const value = setup[field];
      const empty = value === undefined || (Array.isArray(value) && value.length === 0);
      if (empty) document.delete(field);
      else document.set(field, document.createNode(value));
    }
    await writeSafely(directory, setupFileName, document.toString());
  });

const environmentPath = ".env";
const privateMode = 0o600;

export const readEnvironment = (project: Project): Effect.Effect<Map<string, string>, UserError> =>
  onDisk(environmentPath, async () =>
    readValues((await readIfPresent(join(project.directory, environmentPath))) ?? ""),
  );

const changeEnvironment = (
  project: Project,
  change: (text: string) => string,
): Effect.Effect<void, UserError> =>
  onDisk(environmentPath, async () => {
    const before = await readIfPresent(join(project.directory, environmentPath));
    const after = change(before ?? "");
    if (after !== before) {
      await writeSafely(project.directory, environmentPath, after, privateMode);
    } else if (before !== undefined) {
      // A hand-made .env is usually readable by everyone. A link is left alone.
      const path = join(project.directory, environmentPath);
      if ((await lstat(path)).isFile()) await chmod(path, privateMode);
    }
  });

export const storeValue = (
  project: Project,
  entry: EnvironmentEntry,
  value: string,
): Effect.Effect<void, UserError> =>
  changeEnvironment(project, (text) => setValue(text, entry, value));

export const forgetValue = (project: Project, name: string): Effect.Effect<void, UserError> =>
  changeEnvironment(project, (text) => removeValue(text, name));

/** Adds whatever is missing from `.env`. Existing values always stay. */
export const completeEnvironment = (project: Project): Effect.Effect<void, UserError> =>
  changeEnvironment(project, (text) => {
    const existing = readValues(text);
    return environmentOf(project.setup)
      .filter((entry) => !existing.has(entry.name))
      .reduce((current, entry) => {
        if (entry.value.kind === "fixed") return setValue(current, entry, entry.value.text);
        const value = entry.value.kind === "generate" ? randomBytes(32).toString("base64url") : "";
        return setValue(current, entry, value);
      }, text);
  });
