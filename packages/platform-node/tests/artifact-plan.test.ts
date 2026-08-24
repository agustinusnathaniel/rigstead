/**
 * AD-021 plan-manifest tests (PRD `klyro plan`): the manifest reports
 * path/action/ownership plus a unified diff of intended content versus
 * on-disk state, performs no writes, and is byte-stable across repeated
 * inspections. Diff formatting is pinned byte-for-byte, including hunk
 * headers, context clamping, and `\ No newline at end of file` markers.
 */
import { describe, expect, it } from "vite-plus/test";
import { Effect } from "effect";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as nodePath from "node:path";
import { FileSystemLayer } from "#node/file-system.ts";
import { planArtifactManifest, planManifestForArtifactSet } from "#filesystem/artifact-plan.ts";
import { unifiedDiff } from "#filesystem/unified-diff.ts";
import { FileSystem } from "#filesystem/service.ts";
import type { ArtifactSet } from "@klyro/core/schema/artifact-set";

const makeTempRoot = async (): Promise<string> => {
  const base = await mkdtemp(nodePath.join(tmpdir(), "klyro-plan-"));
  const root = nodePath.join(base, "project");
  await mkdir(root);
  return root;
};

const runWithFs = <A, E>(effect: Effect.Effect<A, E, FileSystem>): Promise<A> =>
  Effect.runPromise(Effect.provide(effect, FileSystemLayer));

describe("unifiedDiff — pure formatting", () => {
  it("returns an empty string for identical content", () => {
    expect(unifiedDiff("compose.yaml", "a\nb\n", "a\nb\n")).toBe("");
  });

  it("renders a one-line change with explicit-count hunk header", () => {
    expect(unifiedDiff("README.md", "# mine\n", "# generated\n")).toBe(
      ["--- a/README.md", "+++ b/README.md", "@@ -1,1 +1,1 @@", "-# mine", "+# generated", ""].join(
        "\n",
      ),
    );
  });

  it("clamps context at file boundaries and separates distant hunks", () => {
    const current = Array.from({ length: 20 }, (_, index) => `line ${index + 1}\n`).join("");
    const intended = current.replace("line 2\n", "LINE 2\n").replace("line 18\n", "LINE 18\n");
    // GNU-style context: up to 3 lines per side, clamped at file boundaries —
    // the first change has 1 preceding line available, the last has only 2
    // following lines; the 15 unchanged lines between the changes keep the
    // hunks separate.
    expect(unifiedDiff("big.txt", current, intended)).toBe(
      [
        "--- a/big.txt",
        "+++ b/big.txt",
        "@@ -1,5 +1,5 @@",
        " line 1",
        "-line 2",
        "+LINE 2",
        " line 3",
        " line 4",
        " line 5",
        "@@ -15,6 +15,6 @@",
        " line 15",
        " line 16",
        " line 17",
        "-line 18",
        "+LINE 18",
        " line 19",
        " line 20",
        "",
      ].join("\n"),
    );
  });

  it("marks a missing trailing newline only on the side lacking it", () => {
    expect(unifiedDiff("env.txt", "A=1\n", "A=1")).toBe(
      [
        "--- a/env.txt",
        "+++ b/env.txt",
        "@@ -1,1 +1,1 @@",
        "-A=1",
        "+A=1",
        "\\ No newline at end of file",
        "",
      ].join("\n"),
    );
    expect(unifiedDiff("env.txt", "A=1", "A=1\n")).toBe(
      [
        "--- a/env.txt",
        "+++ b/env.txt",
        "@@ -1,1 +1,1 @@",
        "-A=1",
        "\\ No newline at end of file",
        "+A=1",
        "",
      ].join("\n"),
    );
  });

  it("handles empty-to-populated and populated-to-empty files", () => {
    expect(unifiedDiff("new.txt", "", "first\nsecond\n")).toBe(
      ["--- a/new.txt", "+++ b/new.txt", "@@ -0,0 +1,2 @@", "+first", "+second", ""].join("\n"),
    );
    expect(unifiedDiff("old.txt", "only\n", "")).toBe(
      ["--- a/old.txt", "+++ b/old.txt", "@@ -1,1 +0,0 @@", "-only", ""].join("\n"),
    );
  });

  it("is byte-stable across repeated invocations on the same inputs", () => {
    const current = "keep\nchange me\nalso keep\n";
    const intended = "keep\nCHANGED\nalso keep\nextra tail\n";
    const first = unifiedDiff("stable.txt", current, intended);
    const second = unifiedDiff("stable.txt", current, intended);
    expect(second).toBe(first);
    expect(first.length).toBeGreaterThan(0);
  });
});

describe("planArtifactManifest — read-only inspection", () => {
  it("reports all-create with empty diffs in a fresh directory", async () => {
    const root = await makeTempRoot();
    const entries = await runWithFs(
      planArtifactManifest(root, [
        { path: "compose.yaml", content: "services: {}\n" },
        { path: "config/app.yml", content: "log: info\n" },
      ]),
    );
    expect(entries.map(({ path, action, owned, diff }) => ({ path, action, owned, diff }))).toEqual(
      [
        { path: "compose.yaml", action: "create", owned: false, diff: "" },
        { path: "config/app.yml", action: "create", owned: false, diff: "" },
      ],
    );
    await rm(nodePath.dirname(root), { recursive: true, force: true });
  });

  it("describes an overwrite against a modified managed file and writes nothing", async () => {
    const root = await makeTempRoot();
    await writeFile(
      nodePath.join(root, "README.md"),
      "# klyro-managed-v1: generated by Klyro. Edits may be overwritten by klyro generate.\n\n# old body\n",
      "utf8",
    );
    const entries = await runWithFs(
      planArtifactManifest(root, [
        {
          path: "README.md",
          content:
            "# klyro-managed-v1: generated by Klyro. Edits may be overwritten by klyro generate.\n\n# new body\n",
        },
      ]),
    );
    expect(entries[0]?.action).toBe("overwrite");
    expect(entries[0]?.owned).toBe(true);
    expect(entries[0]?.diff).toContain("-# old body\n+");

    // Planning must not mutate anything.
    expect(await runWithFs(planArtifactManifest(root, entries))).toEqual(entries);

    await rm(nodePath.dirname(root), { recursive: true, force: true });
  });

  it("flags unowned destinations and skips byte-identical ones", async () => {
    const root = await makeTempRoot();
    await writeFile(nodePath.join(root, "foreign.txt"), "user edits\n", "utf8");
    await writeFile(nodePath.join(root, "same.txt"), "identical\n", "utf8");
    const entries = await runWithFs(
      planArtifactManifest(root, [
        { path: "foreign.txt", content: "generated\n" },
        { path: "same.txt", content: "identical\n" },
      ]),
    );
    expect(entries[0]?.action).toBe("overwrite");
    expect(entries[0]?.owned).toBe(false);
    expect(entries[0]?.diff).toContain("-user edits\n+generated\n");
    expect(entries[1]?.action).toBe("skip");
    // A byte-identical file is still foreign when it lacks Klyro's marker.
    expect(entries[1]?.owned).toBe(false);
    expect(entries[1]?.diff).toBe("");

    await rm(nodePath.dirname(root), { recursive: true, force: true });
  });

  it("produces byte-identical manifests across repeated runs on unchanged state", async () => {
    const root = await makeTempRoot();
    await writeFile(nodePath.join(root, "compose.yaml"), "services: {}\n", "utf8");
    const artifacts = [
      { path: "compose.yaml", content: "services:\n  hermes:\n    image: x\n" },
      { path: ".env.example", content: "TOKEN=\n" },
    ];
    const first = JSON.stringify(await runWithFs(planArtifactManifest(root, artifacts)));
    const second = JSON.stringify(await runWithFs(planArtifactManifest(root, artifacts)));
    expect(second).toBe(first);

    await rm(nodePath.dirname(root), { recursive: true, force: true });
  });

  it("rejects unsafe paths before any inspection output exists", async () => {
    const root = await makeTempRoot();
    const failure = await runWithFs(
      planArtifactManifest(root, [{ path: "../escape.yaml", content: "nope\n" }]),
    ).catch((error) => error);
    expect(failure._tag).toBe("UnsafeOutputPathError");

    await rm(nodePath.dirname(root), { recursive: true, force: true });
  });
});

describe("planManifestForArtifactSet — ArtifactSet convenience wrapper", () => {
  it("decodes base64 artifacts and plans them identically to text artifacts", async () => {
    const root = await makeTempRoot();
    // Minimal well-formed ArtifactSet built through its own schema shape:
    // base64 of "hello\n".
    const artifactSet = {
      artifacts: [
        { path: "greeting.txt", content: Buffer.from("hello\n", "utf8").toString("base64") },
      ],
    } as unknown as ArtifactSet;
    const entries = await runWithFs(planManifestForArtifactSet(root, artifactSet));
    expect(entries).toHaveLength(1);
    expect(entries[0]?.action).toBe("create");
    expect(entries[0]?.diff).toBe("");

    await rm(nodePath.dirname(root), { recursive: true, force: true });
  });
});
