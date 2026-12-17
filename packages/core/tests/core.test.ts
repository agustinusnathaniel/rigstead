import { Result } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { createCommandFor } from "#command.ts";
import { environmentOf, generateProject } from "#generate.ts";
import {
  decodeSetup,
  isKeyName,
  parseSetup,
  stringifySetup,
  validateSetup,
  type Setup,
} from "#setup.ts";

const hermes: Setup = {
  version: 1,
  name: "my-hermes",
  agent: "hermes",
  release: "v1.0.6",
  target: "docker",
  keys: ["OPENCODE_GO_API_KEY", "TELEGRAM_BOT_TOKEN"],
};
const opencode: Setup = {
  version: 1,
  name: "my-code",
  agent: "opencode",
  release: "2.6.0",
  target: "docker",
  port: 4100,
  tools: ["git", "node", "claude-code"],
};
const setups: Record<string, Setup> = {
  "hermes-docker": hermes,
  "hermes-coolify": { ...hermes, target: "coolify", domain: "hermes.example.com" },
  "opencode-docker": opencode,
  "opencode-coolify": {
    ...opencode,
    port: undefined,
    target: "coolify",
    domain: "code.example.com",
    keys: ["OPENCODE_API_KEY"],
  },
};

describe("generateProject", () => {
  for (const [label, setup] of Object.entries(setups)) {
    it(`matches the approved files for ${label}`, async () => {
      for (const file of generateProject(setup)) {
        await expect(file.content).toMatchFileSnapshot(`./approved/${label}/${file.path}.txt`);
      }
    });
  }

  it("never publishes a port beyond this computer", () => {
    const compose = generateProject(hermes).find((file) => file.path === "compose.yaml");
    expect(compose?.content).toContain("127.0.0.1:9120:9120");
  });
});

describe("setup files", () => {
  it.each(Object.entries(setups))("reads back what it wrote for %s", (_label, setup) => {
    const text = stringifySetup(setup);
    const parsed = parseSetup(text);
    expect(Result.isSuccess(parsed) && stringifySetup(parsed.success)).toBe(text);
  });

  it.each([
    ["a tool pack on an agent without any", { ...hermes, tools: ["git"] }, "no tool packs"],
    ["an unknown tool pack", { ...opencode, tools: ["rust"] }, "Choose from: git"],
    ["Coolify without a domain", { ...hermes, target: "coolify" }, "needs a domain"],
    [
      "a domain for local Docker",
      { ...hermes, domain: "a.example.com" },
      "only applies to Coolify",
    ],
    ["an unknown field", { ...hermes, memory: "mem0" }, "memory"],
    ["a name that breaks Compose", { ...hermes, name: "My Agent" }, "name"],
    ["a key that isn't a variable name", { ...hermes, keys: ["a=b"] }, "keys"],
    ["a port out of range", { ...hermes, port: 70_000 }, "port"],
  ])("rejects %s", (_label, input, message) => {
    const decoded = decodeSetup(input);
    expect(Result.isFailure(decoded) && decoded.failure).toContain(message);
  });
});

it("asks for keys and generates sign-in secrets", () => {
  expect(environmentOf(hermes).map((entry) => [entry.name, entry.value.kind])).toEqual([
    ["HERMES_DASHBOARD_BASIC_AUTH_USERNAME", "fixed"],
    ["HERMES_DASHBOARD_BASIC_AUTH_PASSWORD", "generate"],
    ["HERMES_DASHBOARD_BASIC_AUTH_SECRET", "generate"],
    ["OPENCODE_GO_API_KEY", "ask"],
    ["TELEGRAM_BOT_TOKEN", "ask"],
  ]);
});

describe("validateSetup", () => {
  it("accepts a good setup", () => {
    const validation = validateSetup(hermes);
    expect(validation.setup).toEqual(hermes);
    expect(validation.fieldErrors).toEqual({});
    expect(validation.message).toBeUndefined();
  });

  it.each([
    ["name", { ...hermes, name: "My Agent" }],
    ["port", { ...hermes, port: 70_000 }],
    ["domain", { ...hermes, target: "coolify", domain: "not-a-domain" }],
    ["keys", { ...hermes, keys: ["lowercase"] }],
  ] as const)("puts the problem on the %s field", (field, input) => {
    const validation = validateSetup(input);
    expect(validation.setup).toBeUndefined();
    expect(validation.fieldErrors[field]).toBeTypeOf("string");
    expect(validation.fieldErrors[field]?.length).toBeGreaterThan(0);
    expect(validation.message).toBe(validation.fieldErrors[field]);
  });

  it("puts a missing Coolify domain on the domain field", () => {
    const validation = validateSetup({ ...hermes, target: "coolify" });
    expect(validation.fieldErrors.domain).toContain("needs a domain");
  });

  it("puts a tool pack an agent cannot have on the tools field", () => {
    const validation = validateSetup({ ...hermes, tools: ["git"] });
    expect(validation.fieldErrors.tools).toContain("no tool packs");
  });
});

it("recognises key names", () => {
  expect(isKeyName("OPENAI_API_KEY")).toBe(true);
  expect(isKeyName("openai")).toBe(false);
  expect(isKeyName("1KEY")).toBe(false);
  expect(isKeyName("A=B")).toBe(false);
});

it("prints the command that recreates a setup", () => {
  expect(createCommandFor(opencode)).toBe(
    "npx rigstead@latest create my-code --agent opencode --target docker --port 4100 --tools git,node,claude-code",
  );
});
