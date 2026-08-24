/**
 * External Compose validation (PRD "Compose validation"; Global v0.1
 * Acceptance Criteria: generated projects pass `docker compose config`).
 *
 * Writes the complete generated project for each golden fixture into a
 * temporary directory and runs `docker compose config -q` against it. Skipped
 * automatically when Docker is unavailable in the environment (the structural
 * validation in goldens.test.ts remains the dependency-free gate).
 *
 * No `.env` is created: compose environment references are `${NAME}`
 * interpolations, which parse and validate without values — live secrets are
 * never needed for validation.
 */
import { describe, expect, it } from "vite-plus/test";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as nodePath from "node:path";
import { promisify } from "node:util";
import { fullStackStack, generateArtifacts, minimalRuntimeStack } from "./fixtures.ts";

const execFileAsync = promisify(execFile);

let dockerAvailable = false;
try {
  await execFileAsync("docker", ["compose", "version"], { timeout: 15_000 });
  dockerAvailable = true;
} catch {
  dockerAvailable = false;
}

describe("docker compose config (external validation)", () => {
  it.skipIf(!dockerAvailable)(
    "generated full-stack project passes `docker compose config -q`",
    async () => {
      const projectDir = await mkdtemp(nodePath.join(tmpdir(), "klyro-docker-full-"));
      try {
        for (const artifact of generateArtifacts(fullStackStack)) {
          const target = nodePath.join(projectDir, artifact.path);
          await mkdir(nodePath.dirname(target), { recursive: true });
          await writeFile(target, artifact.content, "utf8");
        }
        // -q validates quietly; a non-zero exit fails this test via rejection.
        const { stderr } = await execFileAsync(
          "docker",
          ["compose", "-f", "compose.yaml", "config", "--quiet"],
          { cwd: projectDir, timeout: 60_000 },
        );
        expect(stderr).toBeDefined();
      } finally {
        await rm(projectDir, { recursive: true, force: true });
      }
    },
    120_000,
  );

  it.skipIf(!dockerAvailable)(
    "generated minimal runtime-only project passes `docker compose config -q`",
    async () => {
      const projectDir = await mkdtemp(nodePath.join(tmpdir(), "klyro-docker-min-"));
      try {
        for (const artifact of generateArtifacts(minimalRuntimeStack)) {
          const target = nodePath.join(projectDir, artifact.path);
          await mkdir(nodePath.dirname(target), { recursive: true });
          await writeFile(target, artifact.content, "utf8");
        }
        await execFileAsync("docker", ["compose", "-f", "compose.yaml", "config", "--quiet"], {
          cwd: projectDir,
          timeout: 60_000,
        });
      } finally {
        await rm(projectDir, { recursive: true, force: true });
      }
    },
    120_000,
  );
});
