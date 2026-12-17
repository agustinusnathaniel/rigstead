/** The `rigstead.yaml` format: the few choices every other file is generated from. */
import { Result, Schema, SchemaIssue, SchemaParser } from "effect";
import { parse, stringify } from "yaml";
import { agentIds, agents, targets, type AgentId } from "#catalog.ts";

export const setupFileName = "rigstead.yaml";

const pattern = (regex: RegExp) =>
  Schema.NonEmptyString.pipe(Schema.check(Schema.isPattern(regex)));

const keyPattern = /^[A-Z][A-Z0-9_]*$/;

/** Whether a name can be passed to an agent as an environment variable. */
export function isKeyName(value: string): boolean {
  return keyPattern.test(value);
}

export const Setup = Schema.Struct({
  version: Schema.Literal(1),
  name: pattern(/^[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])?$/),
  agent: Schema.Literals(agentIds),
  release: pattern(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/),
  target: Schema.Literals(targets),
  port: Schema.optional(
    Schema.Natural.pipe(Schema.check(Schema.isBetween({ minimum: 1, maximum: 65_535 }))),
  ),
  domain: Schema.optional(pattern(/^(?=.{1,253}$)([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/)),
  tools: Schema.optional(Schema.Array(Schema.NonEmptyString)),
  keys: Schema.optional(Schema.Array(pattern(keyPattern))),
  coolify: Schema.optional(
    Schema.Struct({ url: pattern(/^https?:\/\/[^\s/]+$/), service: Schema.NonEmptyString }),
  ),
});
export type Setup = typeof Setup.Type;

const formatIssue = SchemaIssue.makeFormatterDefault();

export type SetupField =
  | "name"
  | "agent"
  | "release"
  | "target"
  | "port"
  | "domain"
  | "tools"
  | "keys"
  | "coolify";

interface SetupConflict {
  readonly field: SetupField;
  readonly message: string;
}

const setupFields: ReadonlyArray<SetupField> = [
  "name",
  "agent",
  "release",
  "target",
  "port",
  "domain",
  "tools",
  "keys",
  "coolify",
];

const fieldMessages: Record<SetupField, string> = {
  name: "Use lowercase letters, numbers and hyphens, and start and end with a letter or number.",
  agent: `Choose ${agentIds.map((id) => agents[id].name).join(" or ")}.`,
  release:
    "Use a release name like the one in the catalog, with letters, numbers, dots or hyphens.",
  target: "Choose docker or coolify.",
  port: "Enter a whole number between 1 and 65535, or leave it empty.",
  domain: "Enter a domain like agent.example.com.",
  tools: "Choose tool packs from the list for this agent.",
  keys: "Key names use capital letters, numbers and underscores, and start with a letter.",
  coolify: "The coolify settings are incomplete.",
};

/** Rules that involve more than one field. Returns the first problem in plain words. */
function findConflictDetails(input: Readonly<Record<string, unknown>>): SetupConflict | undefined {
  const agent =
    typeof input.agent === "string" && Object.hasOwn(agents, input.agent)
      ? agents[input.agent as AgentId]
      : undefined;
  if (agent !== undefined && Array.isArray(input.tools)) {
    const unknown = input.tools.find(
      (id) => typeof id !== "string" || !agent.tools.some((pack) => pack.id === id),
    );
    if (unknown !== undefined) {
      const available = agent.tools.map((pack) => pack.id).join(", ");
      return {
        field: "tools",
        message:
          available === ""
            ? `${agent.name} has no tool packs, so "${String(unknown)}" can't be added.`
            : `"${String(unknown)}" isn't a tool pack for ${agent.name}. Choose from: ${available}.`,
      };
    }
  }
  if (input.target === "coolify" && input.domain === undefined) {
    return { field: "domain", message: "Coolify needs a domain, for example agent.example.com." };
  }
  if (input.target === "coolify" && input.port !== undefined) {
    return { field: "port", message: "Coolify routes by domain, so remove the port." };
  }
  if (input.target === "docker" && input.domain !== undefined) {
    return {
      field: "domain",
      message: "A domain only applies to Coolify. Remove it, or use the coolify target.",
    };
  }
  if (input.target === "docker" && input.coolify !== undefined) {
    return {
      field: "coolify",
      message: "The coolify section only applies to the coolify target.",
    };
  }
  return undefined;
}

function findConflict(setup: Setup): string | undefined {
  return findConflictDetails(setup as unknown as Readonly<Record<string, unknown>>)?.message;
}

export interface SetupValidation {
  readonly setup: Setup | undefined;
  readonly fieldErrors: Readonly<Partial<Record<SetupField, string>>>;
  readonly message: string | undefined;
}

/** Validates a setup for display: one plain message per field that needs fixing. */
export function validateSetup(input: unknown): SetupValidation {
  const decoded = decodeSetup(input);
  if (Result.isSuccess(decoded)) {
    return { setup: decoded.success, fieldErrors: {}, message: undefined };
  }
  const fieldErrors: Partial<Record<SetupField, string>> = {};
  if (typeof input === "object" && input !== null) {
    const record = input as Readonly<Record<string, unknown>>;
    for (const field of setupFields) {
      const result = SchemaParser.decodeUnknownResult(Setup.fields[field])(record[field]);
      if (Result.isFailure(result)) fieldErrors[field] = fieldMessages[field];
    }
    const conflict = findConflictDetails(record);
    if (conflict !== undefined && fieldErrors[conflict.field] === undefined) {
      fieldErrors[conflict.field] = conflict.message;
    }
  }
  const message =
    setupFields.map((field) => fieldErrors[field]).find((text) => text !== undefined) ??
    decoded.failure;
  return { setup: undefined, fieldErrors, message };
}

export function decodeSetup(input: unknown): Result.Result<Setup, string> {
  const decoded = SchemaParser.decodeUnknownResult(Setup, {
    errors: "all",
    onExcessProperty: "error",
  })(input);
  if (Result.isFailure(decoded)) return Result.fail(formatIssue(decoded.failure));
  const conflict = findConflict(decoded.success);
  return conflict === undefined ? Result.succeed(decoded.success) : Result.fail(conflict);
}

export function parseSetup(text: string): Result.Result<Setup, string> {
  let value: unknown;
  try {
    value = parse(text);
  } catch (cause) {
    return Result.fail(cause instanceof Error ? cause.message : String(cause));
  }
  return decodeSetup(value);
}

export function stringifySetup(setup: Setup): string {
  const { version, name, agent, release, target, port, domain, tools, keys, coolify } = setup;
  return stringify({
    version,
    name,
    agent,
    release,
    target,
    ...(port !== undefined && { port }),
    ...(domain !== undefined && { domain }),
    ...(tools !== undefined && tools.length > 0 && { tools }),
    ...(keys !== undefined && keys.length > 0 && { keys }),
    ...(coolify !== undefined && { coolify }),
  });
}

/** The address the agent's web app is opened at. */
export function publicUrl(setup: Setup): string {
  return setup.target === "coolify"
    ? `https://${setup.domain}`
    : `http://localhost:${setup.port ?? agents[setup.agent].port}`;
}
