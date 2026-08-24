/**
 * Safe-filesystem behavior tests (US-06, PRD "Safe Filesystem Behavior"):
 * atomic writes, explicit overwrite policy enforcement, owned-file marker
 * identification, path safety, and temp-file cleanup — all against real temp
 * directories through the Node layer.
 */
import { describe, expect, it } from "vite-plus/test";
import { Effect, Layer } from "effect";
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as nodePath from "node:path";
import type { ArtifactPath } from "@klyro/core/schema/primitives";
import type { Base64Content } from "@klyro/core/schema/artifact-set";
import { FileSystemLayer } from "#node/file-system.ts";
import {
  artifactSetToTextArtifacts,
  planArtifactActions,
  writeArtifacts,
} from "#filesystem/artifact-writer.ts";
import {
  KLYRO_MANAGED_MARKER,
  isManagedContent,
  managedFileHeader,
} from "#filesystem/owned-file.ts";
import {
  FileWriteError,
  OverwriteConflictError,
  UnsafeOutputPathError,
} from "#filesystem/errors.ts";
import { FileSystem, FileSystemOpError, type FileSystemOps } from "#filesystem/service.ts";

const makeTempRoot = async (): Promise<string> => {
  const base = await mkdtemp(nodePath.join(tmpdir(), "klyro-fs-"));
  const root = nodePath.join(base, "project");
  await mkdir(root);
  return root;
};

const runWithFs = <A, E>(effect: Effect.Effect<A, E, FileSystem>): Promise<A> =>
  Effect.runPromise(Effect.provide(effect, FileSystemLayer));

describe("writeArtifacts — atomic creation", () => {
  it("creates a new file with exact content and reports the action", async () => {
    const root = await makeTempRoot();
    const written = await runWithFs(
      writeArtifacts(root, [{ path: "compose.yaml", content: "services: {}\n" }]),
    );
    expect(written).toEqual([{ path: "compose.yaml", action: "create" }]);
    expect(await readFile(nodePath.join(root, "compose.yaml"), "utf8")).toBe("services: {}\n");
    await rm(nodePath.dirname(root), { recursive: true, force: true });
  });

  it("creates missing parent directories for nested paths", async () => {
    const root = await makeTempRoot();
    const written = await runWithFs(
      writeArtifacts(root, [{ path: "config/hermes/app.yml", content: "log: info\n" }]),
    );
    expect(written).toHaveLength(1);
    expect(await readFile(nodePath.join(root, "config/hermes/app.yml"), "utf8")).toBe(
      "log: info\n",
    );
    await rm(nodePath.dirname(root), { recursive: true, force: true });
  });

  it("leaves no temporary residue after a successful run", async () => {
    const root = await makeTempRoot();
    await runWithFs(
      writeArtifacts(root, [
        { path: "a.txt", content: "a" },
        { path: "nested/b.txt", content: "b" },
      ]),
    );
    const entries = await readdir(root, { recursive: true });
    expect(entries.filter((entry) => entry.includes("klyro-tmp"))).toEqual([]);
    await rm(nodePath.dirname(root), { recursive: true, force: true });
  });

  it("rejects duplicate destinations before creating either staged file", async () => {
    const root = await makeTempRoot();
    const failure = await runWithFs(
      Effect.flip(
        writeArtifacts(root, [
          { path: "duplicate.txt", content: "first" },
          { path: "duplicate.txt", content: "second" },
        ]),
      ),
    );
    expect(failure).toBeInstanceOf(UnsafeOutputPathError);
    if (failure instanceof UnsafeOutputPathError) {
      expect(failure.code).toBe("KL-FS-001");
      expect(failure.message).toContain("duplicate destination");
    }
    await expect(readFile(nodePath.join(root, "duplicate.txt"), "utf8")).rejects.toThrow();
    await rm(nodePath.dirname(root), { recursive: true, force: true });
  });
});

describe("writeArtifacts — overwrite policy", () => {
  it("requires the exact managed marker prefix, not a token mention", () => {
    expect(isManagedContent("# user note: klyro-managed-v1 is not generated\n")).toBe(false);
    expect(isManagedContent(`${managedFileHeader("#")}\n`)).toBe(true);
  });

  it("refuses to overwrite an existing file under the default policy", async () => {
    const root = await makeTempRoot();
    await writeFile(nodePath.join(root, "README.md"), "user content", "utf8");
    const failure = await runWithFs(
      Effect.flip(writeArtifacts(root, [{ path: "README.md", content: "generated" }])),
    );
    expect(failure).toBeInstanceOf(OverwriteConflictError);
    if (!(failure instanceof OverwriteConflictError)) return;
    expect(failure.code).toBe("KL-FS-002");
    expect(failure.conflicts).toEqual([{ path: "README.md", owned: false }]);
    // The user file is untouched.
    expect(await readFile(nodePath.join(root, "README.md"), "utf8")).toBe("user content");
    await rm(nodePath.dirname(root), { recursive: true, force: true });
  });

  it("overwrites managed files under overwrite-owned but preserves foreign files", async () => {
    const root = await makeTempRoot();
    const managed = `${managedFileHeader("#")}\nold generated content\n`;
    const foreign = "hand-written by the user\n";
    await writeFile(nodePath.join(root, "compose.yaml"), managed, "utf8");
    await writeFile(nodePath.join(root, "notes.txt"), foreign, "utf8");

    // The conflict on the foreign file aborts the WHOLE set before any write
    // (conflicts are detected before the first byte is written).
    const failure = await runWithFs(
      Effect.flip(
        writeArtifacts(
          root,
          [
            { path: "compose.yaml", content: "new generated content\n" },
            { path: "notes.txt", content: "clobber attempt\n" },
          ],
          { policy: "overwrite-owned" },
        ),
      ),
    );
    expect(failure).toBeInstanceOf(OverwriteConflictError);
    if (failure instanceof OverwriteConflictError) {
      expect(failure.conflicts).toEqual([{ path: "notes.txt", owned: false }]);
    }
    expect(await readFile(nodePath.join(root, "compose.yaml"), "utf8")).toBe(managed);
    expect(await readFile(nodePath.join(root, "notes.txt"), "utf8")).toBe(foreign);

    // Without the conflicting file, the managed file is replaced.
    const written = await runWithFs(
      writeArtifacts(root, [{ path: "compose.yaml", content: "new generated content\n" }], {
        policy: "overwrite-owned",
      }),
    );
    expect(written).toEqual([{ path: "compose.yaml", action: "overwrite" }]);
    expect(await readFile(nodePath.join(root, "compose.yaml"), "utf8")).toBe(
      "new generated content\n",
    );
    await rm(nodePath.dirname(root), { recursive: true, force: true });
  });

  it("replaces any existing file only under the explicit force policy", async () => {
    const root = await makeTempRoot();
    await writeFile(nodePath.join(root, "notes.txt"), "user content", "utf8");
    const written = await runWithFs(
      writeArtifacts(root, [{ path: "notes.txt", content: "forced" }], { policy: "force" }),
    );
    expect(written).toEqual([{ path: "notes.txt", action: "overwrite" }]);
    expect(await readFile(nodePath.join(root, "notes.txt"), "utf8")).toBe("forced");
    expect((await readdir(root)).filter((entry) => entry.includes("klyro-backup"))).toEqual([]);
    await rm(nodePath.dirname(root), { recursive: true, force: true });
  });

  it("skips byte-identical destinations instead of rewriting them", async () => {
    const root = await makeTempRoot();
    const content = `${managedFileHeader("#")}\nidentical\n`;
    await writeFile(nodePath.join(root, "compose.yaml"), content, "utf8");
    const plans = await runWithFs(planArtifactActions(root, [{ path: "compose.yaml", content }]));
    expect(plans).toEqual([{ path: "compose.yaml", action: "skip", owned: true }]);
    const written = await runWithFs(writeArtifacts(root, [{ path: "compose.yaml", content }]));
    expect(written).toEqual([]);
    await rm(nodePath.dirname(root), { recursive: true, force: true });
  });
});

describe("owned-file identification", () => {
  it("recognizes the marker on the first line of generated content", () => {
    expect(isManagedContent(`${managedFileHeader("#")}\nbody`)).toBe(true);
    expect(isManagedContent(`// ${KLYRO_MANAGED_MARKER}: x\nbody`)).toBe(true);
  });

  it("does not recognize user-authored or marker-less content", () => {
    expect(isManagedContent("# a normal comment\nbody")).toBe(false);
    expect(isManagedContent("")).toBe(false);
    // The marker must be on the FIRST line; later mentions do not claim ownership.
    expect(isManagedContent("body\n# klyro-managed-v1 later mention")).toBe(false);
  });
});

describe("path safety", () => {
  it("rejects traversal, absolute paths, and backslashes before touching disk", async () => {
    const root = await makeTempRoot();
    for (const bad of [
      "../escape.yaml",
      "/etc/passwd",
      "config\\hermes.yml",
      "./dot-start",
      "a/../b.yaml",
    ]) {
      const failure = await runWithFs(
        Effect.flip(writeArtifacts(root, [{ path: bad, content: "x" }])),
      );
      expect(failure).toBeInstanceOf(UnsafeOutputPathError);
      if (failure instanceof UnsafeOutputPathError) expect(failure.code).toBe("KL-FS-001");
    }
    await rm(nodePath.dirname(root), { recursive: true, force: true });
  });

  it("rejects writes through a symlinked intermediate directory", async () => {
    const base = await mkdtemp(nodePath.join(tmpdir(), "klyro-symlink-"));
    const root = nodePath.join(base, "project");
    await mkdir(root);
    const outside = nodePath.join(base, "outside");
    await mkdir(outside);
    await symlink(outside, nodePath.join(root, "linked"));

    const failure = await runWithFs(
      Effect.flip(writeArtifacts(root, [{ path: "linked/file.txt", content: "escape" }])),
    );
    expect(failure).toBeInstanceOf(UnsafeOutputPathError);
    // Nothing was written through the link.
    const outsideEntries = await readdir(outside);
    expect(outsideEntries).toEqual([]);
    await rm(base, { recursive: true, force: true });
  });

  it("rejects a symlinked project root for both plan and write", async () => {
    const base = await mkdtemp(nodePath.join(tmpdir(), "klyro-root-link-"));
    const outside = nodePath.join(base, "outside");
    const root = nodePath.join(base, "project-link");
    await mkdir(outside);
    await symlink(outside, root);

    const artifact = { path: "compose.yaml", content: "services: {}\n" };
    const planned = await runWithFs(Effect.flip(planArtifactActions(root, [artifact])));
    const written = await runWithFs(Effect.flip(writeArtifacts(root, [artifact])));
    expect(planned).toBeInstanceOf(UnsafeOutputPathError);
    expect(written).toBeInstanceOf(UnsafeOutputPathError);
    expect(await readdir(outside)).toEqual([]);
    await rm(base, { recursive: true, force: true });
  });

  it("rejects a symlinked ancestor before creating a missing project root", async () => {
    const base = await mkdtemp(nodePath.join(tmpdir(), "klyro-root-ancestor-link-"));
    const outside = nodePath.join(base, "outside");
    const linkedParent = nodePath.join(base, "linked-parent");
    const root = nodePath.join(linkedParent, "project");
    await mkdir(outside);
    await symlink(outside, linkedParent);

    const failure = await runWithFs(
      Effect.flip(writeArtifacts(root, [{ path: "compose.yaml", content: "escape" }])),
    );
    expect(failure).toBeInstanceOf(UnsafeOutputPathError);
    expect(await readdir(outside)).toEqual([]);
    await rm(base, { recursive: true, force: true });
  });

  it("rejects a destination path occupied by a directory", async () => {
    const root = await makeTempRoot();
    await mkdir(nodePath.join(root, "occupied"));
    const failure = await runWithFs(
      Effect.flip(writeArtifacts(root, [{ path: "occupied", content: "x" }])),
    );
    expect(failure).toBeInstanceOf(UnsafeOutputPathError);
    await rm(nodePath.dirname(root), { recursive: true, force: true });
  });
});

describe("writeArtifacts — failure cleanup", () => {
  it("removes temporary residue when a mid-set write fails and reports FileWriteError", async () => {
    const root = await makeTempRoot();
    // A layer whose writer fails for any path containing "bad".
    const failingLayer = Layer.succeed(FileSystem, failingWriter());
    const failure = await Effect.runPromise(
      Effect.provide(
        Effect.flip(
          writeArtifacts(root, [
            { path: "good.txt", content: "ok" },
            { path: "bad.txt", content: "boom" },
          ]),
        ),
        failingLayer,
      ),
    );
    expect(failure).toBeInstanceOf(FileWriteError);
    if (failure instanceof FileWriteError) {
      expect(failure.code).toBe("KL-FS-003");
      expect(failure.path).toContain("bad.txt");
    }
    // Staging failed before commit, so no artifact is left behind.
    await expect(readFile(nodePath.join(root, "good.txt"), "utf8")).rejects.toThrow();
    const entries = await readdir(root, { recursive: true });
    expect(entries.filter((entry) => String(entry).includes("klyro-tmp"))).toEqual([]);
    await rm(nodePath.dirname(root), { recursive: true, force: true });
  });

  it("restores earlier bytes and removes new directories after a mid-commit failure", async () => {
    const root = await makeTempRoot();
    const goodPath = nodePath.join(root, "good.txt");
    const unrelatedPath = nodePath.join(root, "unrelated.txt");
    const failingPath = nodePath.join(root, "new/nested.txt");
    await writeFile(goodPath, "old good\n", "utf8");
    await writeFile(unrelatedPath, "leave me alone\n", "utf8");

    const failingLayer = Layer.succeed(FileSystem, failingCommitWriter(failingPath));
    const failure = await Effect.runPromise(
      Effect.provide(
        Effect.flip(
          writeArtifacts(
            root,
            [
              { path: "good.txt", content: "new good\n" },
              { path: "new/nested.txt", content: "new artifact\n" },
            ],
            { policy: "force" },
          ),
        ),
        failingLayer,
      ),
    );

    expect(failure).toBeInstanceOf(FileWriteError);
    if (failure instanceof FileWriteError) {
      expect(failure.code).toBe("KL-FS-003");
      expect(failure.path).toBe(failingPath);
    }
    expect(await readFile(goodPath, "utf8")).toBe("old good\n");
    expect(await readFile(unrelatedPath, "utf8")).toBe("leave me alone\n");
    await expect(readFile(failingPath, "utf8")).rejects.toThrow();
    await expect(readdir(nodePath.join(root, "new"))).rejects.toThrow();

    const entries = await readdir(root, { recursive: true });
    expect(entries.filter((entry) => String(entry).includes("klyro-tmp"))).toEqual([]);
    expect(entries.filter((entry) => String(entry).includes("klyro-backup"))).toEqual([]);
    await rm(nodePath.dirname(root), { recursive: true, force: true });
  });
});

describe("artifactSetToTextArtifacts", () => {
  it("decodes canonical base64 artifacts into text at the platform boundary", () => {
    const base64 = Buffer.from("services: {}\n", "utf8").toString("base64") as Base64Content;
    const path = "compose.yaml" as ArtifactPath;
    expect(artifactSetToTextArtifacts([{ path, content: base64 }])).toEqual([
      { path: "compose.yaml", content: "services: {}\n" },
    ]);
  });
});

// ---- helpers ------------------------------------------------------------

/** Real behavior except `writeTextFile` fails for paths containing "bad". */
function failingWriter(): FileSystemOps {
  const real = effectiveRealOps();
  return {
    ...real,
    writeTextFile: (path, data) =>
      path.includes("bad")
        ? Effect.fail(
            new FileSystemOpError({
              op: "write",
              path,
              cause: new Error("injected failure"),
            }),
          )
        : real.writeTextFile(path, data),
  };
}

/** Real behavior except one target rename fails during the commit phase. */
function failingCommitWriter(targetPath: string): FileSystemOps {
  const real = effectiveRealOps();
  return {
    ...real,
    renamePath: (from, to) =>
      to === targetPath
        ? Effect.fail(
            new FileSystemOpError({
              op: "rename",
              path: to,
              cause: new Error("injected commit failure"),
            }),
          )
        : real.renamePath(from, to),
  };
}

function effectiveRealOps(): FileSystemOps {
  // Build the real ops by running a trivial effect against the Node layer.
  let ops: FileSystemOps | undefined;
  Effect.runSync(
    Effect.provide(
      Effect.gen(function* () {
        ops = yield* Effect.service(FileSystem);
      }),
      FileSystemLayer,
    ),
  );
  if (ops === undefined) throw new Error("could not materialize real FileSystem ops");
  return ops;
}
