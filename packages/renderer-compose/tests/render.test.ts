/**
 * Renderer tests: determinism, canonical ordering, secret discipline, and the
 * managed-file convention (byte-pinned against the platform-node module).
 */
import { describe, expect, it } from "vite-plus/test";
import { createDeploymentPlan } from "#plan/create-deployment-plan.ts";
import { decodeBase64Text, encodeBase64Text, renderArtifacts } from "#render/render-artifacts.ts";
import { KLYRO_MANAGED_MARKER } from "#model/managed-file.ts";
import type { ResolvedStack } from "@klyro/core/schema/resolved-stack";
import type { DeploymentPlan } from "@klyro/core/schema/deployment-plan";
import {
  fixtureProfile,
  fullStackStack,
  generateArtifacts,
  minimalRuntimeStack,
  resolveFixture,
} from "./fixtures.ts";

const artifactsOf = (stack: "minimal" | "full") =>
  stack === "minimal" ? generateArtifacts(minimalRuntimeStack) : generateArtifacts(fullStackStack);

const planOf = (resolved: ResolvedStack): DeploymentPlan => {
  const planned = createDeploymentPlan(resolved, fixtureProfile);
  if (planned._tag === "Failure") throw new Error(planned.failure.message);
  return planned.success;
};

describe("renderArtifacts — determinism", () => {
  it.each(["minimal", "full"] as const)(
    "%s: generating twice yields byte-identical artifacts",
    (stack) => {
      const first = artifactsOf(stack);
      const second = artifactsOf(stack);
      expect(second).toEqual(first);
      // Byte-level comparison of every file, not merely structural equality.
      for (let index = 0; index < first.length; index += 1) {
        const left = Buffer.from(first[index].content, "utf8");
        const right = Buffer.from(second[index].content, "utf8");
        expect(Buffer.compare(left, right)).toBe(0);
      }
    },
  );

  it("emits artifacts in canonical order with stable paths", () => {
    const paths = artifactsOf("full").map((artifact) => artifact.path);
    expect(paths).toEqual([
      "compose.yaml",
      ".env.example",
      ".gitignore",
      "README.md",
      "config/hermes/config.yaml",
    ]);
  });
});

describe("renderArtifacts — byte hygiene", () => {
  it.each(["minimal", "full"] as const)("%s: LF-only endings everywhere", (stack) => {
    for (const artifact of artifactsOf(stack)) {
      expect(artifact.content.includes("\r")).toBe(false);
      expect(artifact.content.endsWith("\n")).toBe(true);
    }
  });

  it.each(["minimal", "full"] as const)(
    "%s: every artifact carries the managed marker on its first line",
    (stack) => {
      for (const artifact of artifactsOf(stack)) {
        const firstLine = artifact.content.slice(0, artifact.content.indexOf("\n"));
        expect(firstLine.includes(KLYRO_MANAGED_MARKER)).toBe(true);
      }
    },
  );

  it("base64 round-trips through the pure codec", () => {
    const samples = ["", "\n", "héllo ${VAR}\ncompose: true\n", "rocket bytes \u{1F680}"];
    for (const sample of samples) {
      expect(decodeBase64Text(encodeBase64Text(sample))).toBe(sample);
    }
    // Cross-check against the platform reference encoder.
    expect(encodeBase64Text("services:")).toBe(Buffer.from("services:", "utf8").toString("base64"));
  });
});

describe("renderArtifacts — secret discipline", () => {
  it("renders environment values as name references only, never literals", () => {
    const compose = artifactsOf("full").find((file) => file.path === "compose.yaml");
    expect(compose).toBeDefined();
    if (!compose) return;
    expect(compose.content).toContain("OPENROUTER_API_KEY: ${OPENROUTER_API_KEY}");
    expect(compose.content).toContain("TELEGRAM_BOT_TOKEN: ${TELEGRAM_BOT_TOKEN}");
    expect(compose.content).toContain('HERMES_DASHBOARD: "1"');
    expect(compose.content).toContain('MNEMOSYNE_HOST_LLM_ENABLED: "true"');
    // Every user-supplied environment value is a pure ${NAME}
    // interpolation; curated non-secret literals are pinned separately.
    for (const line of compose.content.split("\n")) {
      const match = /^\s+([A-Z][A-Z0-9_]*): (.+)$/.exec(line);
      if (
        match &&
        match[1] !== "HERMES_DASHBOARD" &&
        match[1] !== "HERMES_DASHBOARD_HOST" &&
        match[1] !== "API_SERVER_ENABLED" &&
        match[1] !== "API_SERVER_HOST" &&
        !match[1].startsWith("MNEMOSYNE_")
      ) {
        expect(match[2]).toBe(`\${${match[1]}}`);
      }
    }
  });

  it("rejects a secret environment reference that carries a literal value", () => {
    const plan = planOf(resolveFixture(fullStackStack));
    const secret = plan.environmentReferences.find(
      (reference) => reference.name === "OPENROUTER_API_KEY",
    );
    expect(secret).toBeDefined();
    if (secret === undefined) return;
    const result = renderArtifacts({
      ...plan,
      environmentReferences: [
        {
          name: secret.name,
          secret: true,
          value: "LIVE-SECRET",
          consumedBy: "hermes",
        },
      ],
    });
    expect(result._tag).toBe("Failure");
    if (result._tag === "Failure") expect(result.failure.code).toBe("KL-RND-002");
  });

  it(".env.example carries placeholder names plus documentation only", () => {
    const envExample = artifactsOf("full").find((file) => file.path === ".env.example");
    expect(envExample).toBeDefined();
    if (!envExample) return;
    expect(envExample.content).toContain("OPENROUTER_API_KEY=");
    expect(envExample.content).toContain("# SECRET — required by hermes");
    expect(envExample.content).toContain("TELEGRAM_ALLOWED_USERS=");
    expect(envExample.content).toContain("HERMES_DASHBOARD_BASIC_AUTH_USERNAME=");
    expect(envExample.content).not.toContain("HERMES_DASHBOARD=");
    expect(envExample.content).not.toContain("MNEMOSYNE_HOST_LLM_ENABLED=");
    // Every value position stays empty.
    for (const line of envExample.content.split("\n")) {
      if (/^[A-Z][A-Z0-9_]*=/.test(line)) {
        expect(line.endsWith("=")).toBe(true);
      }
    }
  });
});

describe("renderArtifacts — failure modes", () => {
  it("rejects plans with more than one network (KL-RND-002)", () => {
    const plan = planOf(resolveFixture(fullStackStack));
    const result = renderArtifacts({
      ...plan,
      networks: [{ name: "a" }, { name: "b" }],
    });
    expect(result._tag).toBe("Failure");
    if (result._tag === "Failure") expect(result.failure.code).toBe("KL-RND-002");
  });

  it("rejects imageless services instead of emitting invalid compose (KL-RND-002)", () => {
    const plan = planOf(resolveFixture(minimalRuntimeStack));
    const result = renderArtifacts({
      ...plan,
      logicalServices: [{ ...plan.logicalServices[0], image: undefined }],
    });
    expect(result._tag).toBe("Failure");
    if (result._tag === "Failure") expect(result.failure.code).toBe("KL-RND-002");
  });
});
