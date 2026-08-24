/**
 * `klyro validate` contract tests (US-03, exit-code contract): every failure
 * class asserts the EXACT stable diagnostic code and the mapped exit code;
 * success prints a confirmation to stdout and nothing to stderr. Validation
 * never writes files.
 */
import { afterAll, describe, expect, it } from "vite-plus/test";
import { rm, writeFile } from "node:fs/promises";
import * as nodePath from "node:path";
import { makeTempDir, runCli, writeFullStackSpec } from "./helpers/run-cli.ts";

const tempRoots: Array<string> = [];
async function specDir(): Promise<string> {
  const dir = await makeTempDir("klyro-cli-validate-");
  tempRoots.push(dir);
  return dir;
}

afterAll(async () => {
  for (const dir of tempRoots.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

describe("klyro validate — happy path", () => {
  it("prints a confirmation on stdout with exit code 0", async () => {
    const dir = await specDir();
    const specPath = await writeFullStackSpec(dir);
    const run = await runCli(["validate", specPath]);
    expect(run.code).toBe(0);
    expect(run.stderr).toBe("");
    expect(run.stdout).toBe(
      'OK "personal-agent" is valid (4 provider(s), 5 secret reference(s) by name).\n',
    );
  });

  it("emits machine-readable JSON with --json", async () => {
    const dir = await specDir();
    const specPath = await writeFullStackSpec(dir);
    const run = await runCli(["validate", specPath, "--json"]);
    expect(run.code).toBe(0);
    const document = JSON.parse(run.stdout) as {
      valid: boolean;
      stackName: string;
      providers: Array<string>;
      requiredSecrets: Array<string>;
    };
    expect(document.valid).toBe(true);
    expect(document.stackName).toBe("personal-agent");
    // Secrets are reported by NAME only (PRD Security and Privacy).
    expect(document.requiredSecrets).toEqual([
      "OPENROUTER_API_KEY",
      "TELEGRAM_BOT_TOKEN",
      "HERMES_DASHBOARD_BASIC_AUTH_PASSWORD",
      "HERMES_DASHBOARD_BASIC_AUTH_SECRET",
      "API_SERVER_KEY",
    ]);
  });
});

describe("klyro validate — failure classes (exact codes + exit codes)", () => {
  const cases: Array<{
    readonly name: string;
    readonly yaml: string | null;
    readonly expectedCode: string;
    readonly expectedExit: number;
    /** Exact locating context after the code; `"SPEC_PATH"` = the absolute spec path. */
    readonly expectedContext?: string | undefined;
  }> = [
    {
      name: "unreadable file -> KL-CFG-001 -> exit 2",
      yaml: null,
      expectedCode: "KL-CFG-001",
      expectedExit: 2,
      expectedContext: "SPEC_PATH",
    },
    {
      name: "malformed YAML -> KL-CFG-002 -> exit 2",
      yaml: "not: yaml: [\n",
      expectedCode: "KL-CFG-002",
      expectedExit: 2,
      expectedContext: "SPEC_PATH",
    },
    {
      name: "schema violation (unknown field) -> KL-CFG-003 -> exit 2",
      yaml: [
        "apiVersion: klyro.dev/v1alpha1",
        "kind: AgentStack",
        "metadata:",
        "  name: broken-agent",
        "spec:",
        "  runtime:",
        "    provider: hermes",
        "  interfaces: []",
        "  deployment:",
        "    renderer: compose",
        "  unexpectedField: true",
        "",
      ].join("\n"),
      expectedCode: "KL-CFG-003",
      expectedExit: 2,
      expectedContext: "SPEC_PATH",
    },
    {
      // US-03: resolution failures identify the relevant FIELD.
      name: "unknown runtime provider -> KL-RES-001 -> exit 3",
      yaml: [
        "apiVersion: klyro.dev/v1alpha1",
        "kind: AgentStack",
        "metadata:",
        "  name: ghost-agent",
        "spec:",
        "  runtime:",
        "    provider: ghost-runtime",
        "  interfaces: []",
        "  deployment:",
        "    renderer: compose",
        "",
      ].join("\n"),
      expectedCode: "KL-RES-001",
      expectedExit: 3,
      expectedContext: "spec.runtime.provider",
    },
    {
      name: "unsatisfied capability -> KL-RES-002 -> exit 3",
      yaml: [
        "apiVersion: klyro.dev/v1alpha1",
        "kind: AgentStack",
        "metadata:",
        "  name: mismatched-agent",
        "spec:",
        "  runtime:",
        "    provider: mnemosyne",
        "  interfaces:",
        "    - provider: telegram",
        "  deployment:",
        "    renderer: compose",
        "",
      ].join("\n"),
      expectedCode: "KL-RES-002",
      expectedExit: 3,
    },
    {
      name: "unknown model provider -> KL-RES-003 -> exit 3",
      yaml: [
        "apiVersion: klyro.dev/v1alpha1",
        "kind: AgentStack",
        "metadata:",
        "  name: orphan-agent",
        "spec:",
        "  runtime:",
        "    provider: hermes",
        "  interfaces: []",
        "  model:",
        "    provider: ghost-models",
        "    model: some/model",
        "    credential:",
        "      environment: GHOST_API_KEY",
        "  deployment:",
        "    renderer: compose",
        "",
      ].join("\n"),
      expectedCode: "KL-RES-003",
      expectedExit: 3,
      expectedContext: "spec.model.provider",
    },
    {
      name: "model provider without model-access -> KL-RES-009 -> exit 3",
      yaml: [
        "apiVersion: klyro.dev/v1alpha1",
        "kind: AgentStack",
        "metadata:",
        "  name: invalid-model-agent",
        "spec:",
        "  runtime:",
        "    provider: hermes",
        "  interfaces: []",
        "  model:",
        "    provider: mnemosyne",
        "    model: invalid/model",
        "    credential:",
        "      environment: MNEMOSYNE_API_KEY",
        "  deployment:",
        "    renderer: compose",
        "",
      ].join("\n"),
      expectedCode: "KL-RES-009",
      expectedExit: 3,
      expectedContext: "spec.model.provider",
    },
    {
      name: "memory provider without a binding -> KL-RES-007 -> exit 3",
      yaml: [
        "apiVersion: klyro.dev/v1alpha1",
        "kind: AgentStack",
        "metadata:",
        "  name: unbound-memory-agent",
        "spec:",
        "  runtime:",
        "    provider: hermes",
        "  memory:",
        "    provider: openrouter",
        "  interfaces: []",
        "  deployment:",
        "    renderer: compose",
        "",
      ].join("\n"),
      expectedCode: "KL-RES-007",
      expectedExit: 3,
      expectedContext: "spec.memory.provider",
    },
    {
      // Provider role validation runs before binding conflict inspection when
      // the selected runtime is not a runtime provider.
      name: "runtime role mismatch -> KL-RES-006 -> exit 3",
      yaml: [
        "apiVersion: klyro.dev/v1alpha1",
        "kind: AgentStack",
        "metadata:",
        "  name: conflicted-agent",
        "spec:",
        "  runtime:",
        "    provider: openrouter",
        "  interfaces: []",
        "  deployment:",
        "    renderer: compose",
        "",
      ].join("\n"),
      expectedCode: "KL-RES-006",
      expectedContext: "spec.runtime.provider",
      expectedExit: 3,
    },
  ];

  for (const testCase of cases) {
    it(testCase.name, async () => {
      const dir = await specDir();
      let specPath: string;
      if (testCase.yaml === null) {
        specPath = nodePath.join(dir, "does-not-exist.yaml");
      } else {
        specPath = nodePath.join(dir, "klyro.yaml");
        await writeFile(specPath, testCase.yaml, "utf8");
      }

      const run = await runCli(["validate", specPath]);
      expect(run.code).toBe(testCase.expectedExit);
      // Diagnostics go to stderr; stdout stays data-only even in failure.
      expect(run.stdout).toBe("");
      const context =
        testCase.expectedContext === "SPEC_PATH" ? specPath : testCase.expectedContext;
      if (context === undefined) {
        expect(run.stderr).toContain(testCase.expectedCode);
      } else {
        expect(run.stderr).toContain(`${testCase.expectedCode} [${context}]:`);
      }
    });
  }

  it("renders JSON diagnostics on stderr with --json", async () => {
    const dir = await specDir();
    const specPath = nodePath.join(dir, "absent.yaml");
    const run = await runCli(["validate", specPath, "--json"]);
    expect(run.code).toBe(2);
    expect(run.stdout).toBe("");
    const document = JSON.parse(run.stderr) as {
      valid: boolean;
      diagnostics: Array<{ code: string; message: string; path?: string }>;
    };
    expect(document.valid).toBe(false);
    expect(document.diagnostics[0]?.code).toBe("KL-CFG-001");
    expect(document.diagnostics[0]?.path).toBe(specPath);
  });
});
