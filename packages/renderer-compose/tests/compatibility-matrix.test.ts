/**
 * Cartesian v0.1 compatibility corpus. Every supported memory choice,
 * interface subset, and model-configuration choice must resolve, plan, and
 * render through the same pure pipeline as the two reviewed goldens.
 */
import { describe, expect, it } from "vite-plus/test";
import { StackSpec } from "@klyro/core/schema/stack-spec";
import { decodeUnknownResult } from "@klyro/core/schema/parse";
import { validateGeneratedProject } from "#validation/compose-structure.ts";
import { generateArtifacts } from "./fixtures.ts";

const decodeSpec = decodeUnknownResult(StackSpec);

const makeSpec = (
  memory: "builtin" | "mnemosyne",
  interfaces: ReadonlyArray<"telegram" | "hermes-webui">,
  withModel: boolean,
) => {
  const input = {
    apiVersion: "klyro.dev/v1alpha1",
    kind: "AgentStack",
    metadata: {
      name: `matrix-${memory}-${interfaces.join("-") || "none"}-${withModel ? "model" : "nomodel"}`,
    },
    spec: {
      runtime: { provider: "hermes" },
      ...(memory === "mnemosyne" ? { memory: { provider: "mnemosyne" } } : {}),
      interfaces: interfaces.map((provider) => ({ provider })),
      ...(withModel
        ? {
            model: {
              provider: "openrouter",
              model: "anthropic/example-model",
              credential: { environment: "OPENROUTER_API_KEY" },
            },
          }
        : {}),
      deployment: { renderer: "compose" },
    },
  };
  const decoded = decodeSpec(input);
  if (decoded._tag !== "Success") throw new Error("invalid compatibility matrix fixture");
  return decoded.success;
};

const memoryChoices = ["builtin", "mnemosyne"] as const;
const interfaceChoices = [
  { name: "none", values: [] as const },
  { name: "telegram", values: ["telegram"] as const },
  { name: "hermes-webui", values: ["hermes-webui"] as const },
  { name: "telegram-hermes-webui", values: ["telegram", "hermes-webui"] as const },
];
const matrix = memoryChoices.flatMap((memory) =>
  interfaceChoices.flatMap((interfaces) =>
    [false, true].map((withModel) => ({ memory, interfaces, withModel })),
  ),
);

describe("v0.1 supported compatibility matrix", () => {
  for (const combination of matrix) {
    it(`${combination.memory} + ${combination.interfaces.name} + ${combination.withModel ? "model" : "no model"}`, () => {
      const spec = makeSpec(
        combination.memory,
        combination.interfaces.values,
        combination.withModel,
      );
      const first = generateArtifacts(spec);
      const second = generateArtifacts(spec);

      expect(second).toEqual(first);
      expect(validateGeneratedProject(first)._tag).toBe("Success");
      expect(first.map((artifact) => artifact.path)).toContain("compose.yaml");
      expect(first.map((artifact) => artifact.path)).toContain(".env.example");
    });
  }
});
