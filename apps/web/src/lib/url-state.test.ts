import { describe, expect, it } from "vite-plus/test";
import { agents } from "@rigstead/core/catalog";
import {
  candidateOf,
  defaultDraft,
  encodeDraft,
  parseDraft,
  switchAgent,
  type Draft,
} from "./url-state.ts";

const full: Draft = {
  name: "my-code",
  agent: "opencode",
  release: agents.opencode.release,
  target: "coolify",
  port: "4100",
  domain: "code.example.com",
  tools: ["node", "git"],
  keys: ["OPENCODE_API_KEY", "MY_CUSTOM_KEY"],
};

describe("url state", () => {
  it("round trips a full setup", () => {
    expect(parseDraft(encodeDraft(full))).toEqual({ ...full, port: "" });
  });

  it("round trips a local setup with a port", () => {
    const draft: Draft = { ...full, target: "docker", domain: "", port: "4100" };
    expect(parseDraft(encodeDraft(draft))).toEqual(draft);
  });

  it("encodes the defaults to nothing", () => {
    expect(encodeDraft(defaultDraft())).toBe("");
    expect(parseDraft("")).toEqual(defaultDraft());
  });

  it("leaves out fields that do not apply to the target", () => {
    const encoded = encodeDraft(full);
    expect(encoded).not.toContain("port=");
    expect(encodeDraft({ ...full, target: "docker" })).not.toContain("domain=");
  });

  it("falls back to defaults for broken values", () => {
    const draft = parseDraft("?agent=wat&target=moon&port=abc&tools=git&keys=nope&extra=1");
    expect(draft.agent).toBe("hermes");
    expect(draft.target).toBe("docker");
    expect(draft.port).toBe("");
    expect(draft.tools).toEqual([]);
    expect(draft.keys).toEqual([]);
  });

  it("drops tool packs the chosen agent does not have", () => {
    expect(parseDraft("?agent=hermes&tools=git,node").tools).toEqual([]);
    expect(parseDraft("?agent=opencode&tools=git,rust,git").tools).toEqual(["git"]);
  });

  it("keeps a port outside the range so validation can explain it", () => {
    expect(parseDraft("?port=70000").port).toBe("70000");
  });

  it("keeps valid custom key names and drops the rest", () => {
    expect(parseDraft("?keys=MY_KEY,lower,A=B,MY_KEY").keys).toEqual(["MY_KEY"]);
  });

  it("ignores a broken release name", () => {
    expect(parseDraft("?release=not%20a%20release").release).toBe(agents.hermes.release);
  });
});

describe("candidateOf", () => {
  it("omits the port for Coolify and the domain for Docker", () => {
    expect(candidateOf(full)).not.toHaveProperty("port");
    expect(candidateOf({ ...full, target: "docker" })).not.toHaveProperty("domain");
  });
});

describe("switchAgent", () => {
  it("resets the release, drops tool packs and custom keys stay", () => {
    const draft: Draft = {
      ...full,
      agent: "opencode",
      target: "docker",
      tools: ["git"],
      keys: ["OPENCODE_API_KEY", "TELEGRAM_BOT_TOKEN", "CUSTOM_1"],
    };
    const switched = switchAgent(draft, "hermes");
    expect(switched.release).toBe(agents.hermes.release);
    expect(switched.tools).toEqual([]);
    expect(switched.keys).toEqual(["TELEGRAM_BOT_TOKEN", "CUSTOM_1"]);
  });
});
