import { agentIds, agents, targets, type AgentId, type Target } from "@rigstead/core/catalog";
import { isKeyName, validateSetup } from "@rigstead/core/setup";

/** The chooser choices before validation. Empty strings stay visible so the user can fix them. */
export interface Draft {
  readonly name: string;
  readonly agent: AgentId;
  readonly release: string;
  readonly target: Target;
  readonly port: string;
  readonly domain: string;
  readonly tools: ReadonlyArray<string>;
  readonly keys: ReadonlyArray<string>;
}

export const defaultName = "my-agent";

const defaultAgent: AgentId = "hermes";
const defaultTarget: Target = "docker";

export function defaultDraft(): Draft {
  return {
    name: defaultName,
    agent: defaultAgent,
    release: agents[defaultAgent].release,
    target: defaultTarget,
    port: "",
    domain: "",
    tools: [],
    keys: [],
  };
}

function pick<T extends string>(value: string | null, allowed: ReadonlyArray<T>, fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

function listParam(value: string | null): Array<string> {
  if (value === null) return [];
  return [
    ...new Set(
      value
        .split(",")
        .map((part) => part.trim())
        .filter((part) => part !== ""),
    ),
  ];
}

/**
 * Reads choices from a link. Anything broken or unknown falls back to the
 * default for that choice, so an old link opens a working chooser.
 */
export function parseDraft(search: string | URLSearchParams): Draft {
  const params =
    typeof search === "string"
      ? new URLSearchParams(search.startsWith("?") ? search.slice(1) : search)
      : search;
  const agent = pick(params.get("agent"), agentIds, defaultAgent);
  const target = pick(params.get("target"), targets, defaultTarget);
  const name = params.get("name")?.trim() || defaultName;
  const releaseParam = params.get("release")?.trim();
  const release =
    releaseParam !== undefined &&
    releaseParam !== "" &&
    validateSetup({
      version: 1,
      name: defaultName,
      agent,
      release: releaseParam,
      target: "docker",
    }).setup !== undefined
      ? releaseParam
      : agents[agent].release;
  const portParam = params.get("port")?.trim() ?? "";
  const knownTools = new Set(agents[agent].tools.map((pack) => pack.id));
  return {
    name,
    agent,
    release,
    target,
    port: /^\d+$/.test(portParam) ? portParam : "",
    domain: params.get("domain")?.trim() ?? "",
    tools: listParam(params.get("tools")).filter((id) => knownTools.has(id)),
    keys: listParam(params.get("keys")).filter((name_) => isKeyName(name_)),
  };
}

/** Writes choices into a query string, leaving out anything that is a default or does not apply. */
export function encodeDraft(draft: Draft): string {
  const params = new URLSearchParams();
  if (draft.agent !== defaultAgent) params.set("agent", draft.agent);
  if (draft.target !== defaultTarget) params.set("target", draft.target);
  const name = draft.name.trim();
  if (name !== "" && name !== defaultName) params.set("name", name);
  if (draft.release !== agents[draft.agent].release) params.set("release", draft.release);
  if (draft.target === "docker" && draft.port.trim() !== "") params.set("port", draft.port.trim());
  if (draft.target === "coolify" && draft.domain.trim() !== "") {
    params.set("domain", draft.domain.trim());
  }
  const knownTools = new Set(agents[draft.agent].tools.map((pack) => pack.id));
  const tools = [...new Set(draft.tools)].filter((id) => knownTools.has(id));
  if (tools.length > 0) params.set("tools", tools.join(","));
  const keys = [...new Set(draft.keys)];
  if (keys.length > 0) params.set("keys", keys.join(","));
  return params.toString();
}

/** The setup input for core validation. Fields that do not apply to the target are left out. */
export function candidateOf(draft: Draft): Record<string, unknown> {
  const knownTools = new Set(agents[draft.agent].tools.map((pack) => pack.id));
  const tools = [...new Set(draft.tools)].filter((id) => knownTools.has(id));
  const port = draft.port.trim();
  const domain = draft.domain.trim();
  return {
    version: 1,
    name: draft.name.trim(),
    agent: draft.agent,
    release: draft.release,
    target: draft.target,
    ...(draft.target === "docker" && port !== "" && { port: Number(port) }),
    ...(draft.target === "coolify" && domain !== "" && { domain }),
    ...(tools.length > 0 && { tools }),
    ...(draft.keys.length > 0 && { keys: [...new Set(draft.keys)] }),
  };
}

/** Keeps choices that still apply to the new agent, and resets the release to its catalog release. */
export function switchAgent(draft: Draft, agent: AgentId): Draft {
  const before = agents[draft.agent];
  const next = agents[agent];
  const suggestedBefore = new Set(before.keys.map((key) => key.name));
  const customKeys = draft.keys.filter((name) => !suggestedBefore.has(name));
  const suggestedKeys = next.keys
    .map((key) => key.name)
    .filter((name) => draft.keys.includes(name));
  const knownTools = new Set(next.tools.map((pack) => pack.id));
  return {
    ...draft,
    agent,
    release: next.release,
    tools: draft.tools.filter((id) => knownTools.has(id)),
    keys: [...new Set([...suggestedKeys, ...customKeys])],
  };
}
