/**
 * Golden tests (PRD "Golden tests"; AD-021/AD-023): committed expected
 * artifacts are the reviewed baseline for each reference stack.
 *
 * For every fixture this suite:
 *  1. generates the artifact set TWICE in-process and asserts byte equality
 *     (determinism is a product feature — Architecture Principle 10),
 *  2. structurally validates the generated project,
 *  3. compares every file byte-for-byte against the committed golden tree in
 *     `tests/goldens/<fixture>/`.
 *
 * Golden drift therefore fails both the normal test suite and the dedicated
 * cached Vite+ task (`vp run check-goldens`) wired as a prebuild gate.
 *
 * Regenerating goldens deliberately: run
 *
 *     KLYRO_UPDATE_GOLDENS=1 vp test packages/renderer-compose/tests/goldens.test.ts
 *
 * Golden changes are product changes (PRD) — review the diff like code.
 */
import { describe, expect, it } from "vite-plus/test";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import * as nodePath from "node:path";
import { validateGeneratedProject } from "../src/validation/compose-structure.ts";
import { fullStackStack, generateArtifacts, minimalRuntimeStack } from "./fixtures.ts";

const GOLDEN_ROOT = nodePath.resolve(import.meta.dirname, "goldens");

interface FixtureCase {
  readonly name: string;
  readonly stack: typeof minimalRuntimeStack;
}

const FIXTURES: Array<FixtureCase> = [
  { name: "minimal-runtime", stack: minimalRuntimeStack },
  { name: "full-stack", stack: fullStackStack },
];

/** Recursively collect `<relative path, bytes>` under a directory. */
async function collectFiles(root: string): Promise<Map<string, Buffer>> {
  const collected = new Map<string, Buffer>();
  const walk = async (directory: string): Promise<void> => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const absolute = nodePath.join(directory, entry.name);
      if (entry.isDirectory()) {
        await walk(absolute);
      } else {
        collected.set(nodePath.relative(root, absolute), await readFile(absolute));
      }
    }
  };
  await walk(root);
  return collected;
}

describe("golden projects", () => {
  for (const fixture of FIXTURES) {
    describe(fixture.name, () => {
      const generated = generateArtifacts(fixture.stack);

      it("is deterministic: two in-process generations match byte-for-byte", async () => {
        const first = generateArtifacts(fixture.stack);
        const second = generateArtifacts(fixture.stack);
        expect(second.map((artifact) => artifact.path)).toEqual(
          first.map((artifact) => artifact.path),
        );
        for (let index = 0; index < first.length; index += 1) {
          expect(
            Buffer.compare(
              Buffer.from(first[index].content, "utf8"),
              Buffer.from(second[index].content, "utf8"),
            ),
          ).toBe(0);
        }
      });

      it("passes structural compose validation without Docker", async () => {
        const result = validateGeneratedProject(generated);
        expect(result._tag).toBe("Success");
      });

      it("matches the committed golden tree byte-for-byte", async () => {
        const goldenDir = nodePath.join(GOLDEN_ROOT, fixture.name);

        if (process.env.KLYRO_UPDATE_GOLDENS === "1") {
          // Deliberate regeneration path (documented above); overwrites the
          // committed baseline for review via git diff.
          for (const artifact of generated) {
            const target = nodePath.join(goldenDir, artifact.path);
            await mkdir(nodePath.dirname(target), { recursive: true });
            await writeFile(target, artifact.content, "utf8");
          }
        }

        let goldenFiles: Map<string, Buffer>;
        try {
          goldenFiles = await collectFiles(goldenDir);
        } catch {
          throw new Error(
            `Missing golden tree ${goldenDir}. Generate it with KLYRO_UPDATE_GOLDENS=1 ` +
              "(see module docs) and commit the reviewed output.",
          );
        }

        const generatedMap = new Map(
          generated.map((artifact) => [artifact.path, Buffer.from(artifact.content, "utf8")]),
        );

        expect([...generatedMap.keys()].sort()).toEqual([...goldenFiles.keys()].sort());
        for (const [path, goldenBytes] of goldenFiles) {
          const generatedBytes = generatedMap.get(path);
          expect(generatedBytes).toBeDefined();
          expect(Buffer.compare(generatedBytes ?? Buffer.alloc(0), goldenBytes)).toBe(0);
        }
      });
    });
  }
});
