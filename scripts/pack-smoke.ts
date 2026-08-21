/**
 * Packed-artifact smoke test (PRD Phase 6 / "Package-build tests").
 *
 * Proves the SHIPPED bytes work, not just workspace sources:
 *
 * 1. packs every workspace package with `pnpm pack` (which applies
 *    `publishConfig` rewrites exactly as publishing will);
 * 2. for every library tarball: verifies the publish-time exports rewrite
 *    landed (dist-facing exports replaced the src-facing development map),
 *    that every declared dist target exists inside the tarball, and that a
 *    plain Node ESM import resolves EVERY published subpath through the
 *    extracted dist tree;
 * 3. clean-installs the klyro CLI tarball — the actual distribution unit,
 *    self-contained apart from its declared npm dependencies — into a
 *    throwaway consumer project;
 * 4. drives the installed `klyro` executable through --help, --version,
 *    validate -> plan -> generate against a temp project, plus one expected
 *    schema failure asserting the documented exit code 2.
 *
 * Note on library consumer installs: pnpm resolves dependencies-of-tarball
 * strictly through the registry, so interdependent unpublished library
 * tarballs (@klyro/catalog -> @klyro/core ...) cannot be co-installed
 * locally without standing up a registry. Their packed form is therefore
 * verified by content inspection plus direct ESM import of every exported
 * subpath; full registry-level installation is part of the documented
 * publishing procedure.
 *
 * Requires a prior recursive package build (`pnpm -r build`, run by the
 * root `build` script before this script). Also wired as the uncached
 * `pack-smoke` Vite+ task for standalone use. Exits nonzero on the first
 * broken expectation; on failure the scratch directory is kept and printed.
 */
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import nodePath from "node:path";

const LIBRARIES = [
  "packages/core",
  "packages/catalog",
  "packages/renderer-compose",
  "packages/platform-node",
] as const;
const ALL_PACKAGES = [...LIBRARIES, "apps/cli"] as const;

/** The full-stack reference specification shared with the CLI suites. */
const FULL_STACK_SPEC = [
  "apiVersion: klyro.dev/v1alpha1",
  "kind: AgentStack",
  "",
  "metadata:",
  "  name: personal-agent",
  "",
  "spec:",
  "  runtime:",
  "    provider: hermes",
  "",
  "  memory:",
  "    provider: mnemosyne",
  "",
  "  interfaces:",
  "    - provider: telegram",
  "    - provider: hermes-webui",
  "",
  "  model:",
  "    provider: openrouter",
  "    model: anthropic/example-model",
  "    credential:",
  "      environment: OPENROUTER_API_KEY",
  "",
  "  deployment:",
  "    renderer: compose",
  "",
].join("\n");

/** A spec referencing an unknown provider: resolver-level incompatibility. */
const INCOMPATIBLE_SPEC = FULL_STACK_SPEC.replace(
  "provider: mnemosyne",
  "provider: not-a-real-memory-provider",
);

/** A structurally invalid document: must fail at the schema stage. */
const SCHEMA_INVALID_SPEC = "::: not a klyro document\n";

interface RunResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

function run(
  command: string,
  args: Array<string>,
  options: { cwd?: string } = {},
): Promise<RunResult> {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: { ...process.env, NO_COLOR: "1", CI: "1" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.on("error", rejectPromise);
    child.on("close", (code) => {
      resolvePromise({ code: code ?? -1, stdout, stderr });
    });
  });
}

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(`pack-smoke FAIL: ${message}`);
  console.log(`PASS: ${message}`);
}

interface Manifest {
  name: string;
  version: string;
  dependencies?: Record<string, string>;
  exports?: Record<string, unknown>;
  bin?: Record<string, string>;
}

async function readManifest(pkgDir: string): Promise<Manifest> {
  return JSON.parse(await readFile(nodePath.join(pkgDir, "package.json"), "utf8")) as Manifest;
}

/** pnpm's deterministic tarball name for a package (@klyro/core -> klyro-core-<v>.tgz). */
function tarballName(name: string, version: string): string {
  return `${name.replace(/^@/, "").replace("/", "-")}-${version}.tgz`;
}

const repoRoot = process.cwd();
let scratch: string | undefined;

try {
  // Fail with an actionable message instead of confusing install errors
  // when invoked without a prior recursive build.
  const builtDirs = await Promise.all(
    ALL_PACKAGES.map((pkg) =>
      readdir(nodePath.join(repoRoot, pkg, "dist")).then((files) => ({ pkg, files })),
    ),
  );
  const missingDist = builtDirs.filter(({ files }) => files.length === 0).map(({ pkg }) => pkg);
  if (missingDist.length > 0) {
    throw new Error(
      `missing dist/ output for ${missingDist.join(", ")}; run \`pnpm -r build\` first`,
    );
  }

  scratch = await mkdtemp(nodePath.join(tmpdir(), "klyro-pack-smoke-"));
  const tarballDir = nodePath.join(scratch, "tarballs");
  const unpackedDir = nodePath.join(scratch, "unpacked");
  const consumerDir = nodePath.join(scratch, "consumer");
  const projectDir = nodePath.join(consumerDir, "my-agent");
  await mkdir(consumerDir, { recursive: true });
  await writeFile(
    nodePath.join(consumerDir, "package.json"),
    JSON.stringify({ name: "klyro-pack-smoke-consumer", private: true }, null, 2),
    "utf8",
  );

  // 1. Pack every workspace package.
  for (const pkg of ALL_PACKAGES) {
    const manifest = await readManifest(nodePath.join(repoRoot, pkg));
    const result = await run("pnpm", ["pack", "--pack-destination", tarballDir], {
      cwd: nodePath.join(repoRoot, pkg),
    });
    assert(result.code === 0, `pnpm pack succeeded for ${manifest.name}`);
    await readFile(nodePath.join(tarballDir, tarballName(manifest.name, manifest.version)));
  }

  // 2. Library tarballs: publishConfig rewrite + content + import smoke.
  for (const pkg of LIBRARIES) {
    const { name } = await readManifest(nodePath.join(repoRoot, pkg));
    const tgz = nodePath.join(
      tarballDir,
      tarballName(name, (await readManifest(nodePath.join(repoRoot, pkg))).version),
    );
    // Extract under a node_modules-style path so Node can resolve the
    // package by its own published name during the import smoke.
    const unpacked = nodePath.join(unpackedDir, "node_modules", name);
    await mkdir(unpacked, { recursive: true });
    const untar = await run("tar", ["-xzf", tgz, "-C", unpacked, "--strip-components=1"]);
    assert(untar.code === 0, `${name}: tarball extracts cleanly`);

    const packed = JSON.parse(
      await readFile(nodePath.join(unpacked, "package.json"), "utf8"),
    ) as Manifest;

    // The extracted tree needs the library's npm dependencies resolvable for
    // the import smoke; reuse the workspace's own pinned resolutions.
    const scratchModules = nodePath.join(unpackedDir, "node_modules");
    await mkdir(scratchModules, { recursive: true });
    for (const dep of Object.keys(packed.dependencies ?? {})) {
      const resolvedInWorkspace = nodePath.join(repoRoot, pkg, "node_modules", dep);
      const linkPath = nodePath.join(scratchModules, dep);
      await rm(linkPath, { force: true, recursive: true });
      await symlink(resolvedInWorkspace, linkPath, "dir");
    }

    // The dev-facing src exports must have been replaced by dist exports at
    // pack time (pnpm applies publishConfig when packing).
    const rewritten = Object.entries(packed.exports ?? {}).filter(
      ([key]) => key !== "./package.json",
    );
    assert(rewritten.length > 0, `${name}: packed manifest carries public subpaths`);
    assert(
      rewritten.every(
        ([, target]) => typeof target === "object" && JSON.stringify(target).includes("/dist/"),
      ),
      `${name}: packed manifest exposes dist-facing conditional exports`,
    );

    // Every declared target file must exist inside the tarball, and every
    // published subpath must import through plain Node ESM.
    let hasSources = false;
    for (const [subpath, target] of Object.entries(packed.exports ?? {})) {
      if (subpath === "./package.json") continue;
      hasSources = true;
      if (typeof target !== "object" || target === null)
        throw new Error(`${name}: unexpected export shape for ${subpath}`);
      for (const conditionValue of Object.values(target)) {
        const filePath = nodePath.join(unpacked, String(conditionValue));
        await readFile(filePath);
      }
      const specifier = subpath === "." ? name : `${name}${subpath.slice(1)}`;
      const probe = await run(
        process.execPath,
        ["--input-type=module", "-e", `await import(${JSON.stringify(specifier)})`],
        { cwd: unpackedDir },
      );
      assert(
        probe.code === 0,
        `${name}: ESM import of "${specifier}" resolves through the packed dist`,
      );
    }
    assert(hasSources, `${name}: export map validated`);
  }

  // 3. Clean-install the self-contained CLI tarball into a consumer project.
  const cliManifest = await readManifest(nodePath.join(repoRoot, "apps/cli"));
  const cliTarball = nodePath.join(tarballDir, tarballName(cliManifest.name, cliManifest.version));
  const install = await run("pnpm", ["add", cliTarball], { cwd: consumerDir });
  assert(install.code === 0, "clean install of the packed klyro CLI succeeded");

  // 4. Drive the installed executable end-to-end.
  const binPath = nodePath.join(consumerDir, "node_modules", ".bin", "klyro");
  const packedBin = nodePath.join(consumerDir, "node_modules", "@klyro/cli", "dist", "main.js");
  const shebang = (await readFile(packedBin, "utf8")).split("\n")[0];
  assert(shebang === "#!/usr/bin/env node", "installed CLI preserves the shebang");

  const help = await run(binPath, ["--help"]);
  assert(help.code === 0 && help.stdout.includes("klyro"), "packed CLI answers --help");
  const version = await run(binPath, ["--version"]);
  assert(
    version.code === 0 && version.stdout.trim() === cliManifest.version,
    `packed CLI --version reports the manifest version (${cliManifest.version})`,
  );

  // Non-interactive happy path: validate -> plan -> generate in a temp dir.
  await mkdir(projectDir, { recursive: true });
  const specPath = nodePath.join(projectDir, "klyro.yaml");
  await writeFile(specPath, FULL_STACK_SPEC, "utf8");

  const validateRun = await run(binPath, ["validate", "--config", specPath]);
  assert(validateRun.code === 0, "packed CLI validate exits 0");
  const planRun = await run(binPath, ["plan", "--config", specPath]);
  assert(
    planRun.code === 0 && planRun.stdout.includes("compose.yaml"),
    "packed CLI plan exits 0 and lists compose.yaml",
  );
  // generate writes into the working directory, mirroring generator UX.
  const generateRun = await run(binPath, ["generate", "--config", specPath], { cwd: projectDir });
  assert(generateRun.code === 0, "packed CLI generate exits 0");
  const generated = await readdir(projectDir);
  assert(
    generated.includes("compose.yaml") && generated.includes(".env.example"),
    "generate wrote the expected artifacts",
  );

  // Expected failures keep the documented exit-code contract: schema errors
  // exit 2, unsupported combinations exit 3 (see apps/cli/src/cli.ts).
  const badSpecPath = nodePath.join(projectDir, "bad-schema.yaml");
  await writeFile(badSpecPath, SCHEMA_INVALID_SPEC, "utf8");
  const schemaRun = await run(binPath, ["validate", "--config", badSpecPath]);
  assert(
    schemaRun.code === 2,
    `schema-invalid spec fails with documented exit code 2 (got ${schemaRun.code})`,
  );

  const incompatibleSpecPath = nodePath.join(projectDir, "bad-compat.yaml");
  await writeFile(incompatibleSpecPath, INCOMPATIBLE_SPEC, "utf8");
  const compatRun = await run(binPath, ["validate", "--config", incompatibleSpecPath]);
  assert(
    compatRun.code === 3,
    `unsupported combination fails with documented exit code 3 (got ${compatRun.code})`,
  );

  console.log("\npack-smoke: ALL CHECKS PASSED");
  await rm(scratch, { recursive: true, force: true });
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  console.error(`pack-smoke FAILED; scratch kept for inspection: ${scratch ?? "(none)"}`);
  process.exitCode = 1;
}
