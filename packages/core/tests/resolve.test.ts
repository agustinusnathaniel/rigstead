import { describe, expect, it } from "vite-plus/test";
import { resolveStack } from "../src/resolve.ts";
import {
  catalog,
  missingCapabilityStack,
  supportedStack,
  unknownProviderStack,
} from "./fixtures.ts";

describe("resolveStack — supported fixture", () => {
  const result = resolveStack(supportedStack, catalog);

  it("resolves successfully", () => {
    expect(result._tag).toBe("Success");
  });

  it("selects providers in deterministic spec order", () => {
    if (result._tag !== "Success") throw new Error("expected success");
    expect(result.success.selectedProviders).toEqual([
      "hermes",
      "mnemosyne",
      "telegram",
      "hermes-webui",
    ]);
  });

  it("carries the stack name and model credential as a required secret", () => {
    if (result._tag !== "Success") throw new Error("expected success");
    expect(result.success.stackName).toBe("personal-agent");
    expect(result.success.requiredSecrets).toEqual([{ environment: "OPENROUTER_API_KEY" }]);
  });

  it("produces a conflict-free deployment-neutral stack", () => {
    if (result._tag !== "Success") throw new Error("expected success");
    expect(result.success.unresolvedConflicts).toEqual([]);
    expect(result.success.warnings).toEqual([]);
  });
});

describe("resolveStack — unknown provider reference fixture", () => {
  const result = resolveStack(unknownProviderStack, catalog);

  it("fails instead of silently skipping the reference", () => {
    expect(result._tag).toBe("Failure");
  });

  it("reports the stable KL-RES-001 diagnostic with exact identity", () => {
    if (result._tag !== "Failure") throw new Error("expected failure");
    const error = result.failure;
    expect(error._tag).toBe("UnknownProviderReference");
    expect(error.code).toBe("KL-RES-001");
    if (error._tag !== "UnknownProviderReference") return;
    expect(error.providerId).toBe("ghost-ui");
    expect(error.path).toBe("spec.interfaces[0].provider");
    expect(error.message).toBe(
      'Provider "ghost-ui" referenced at "spec.interfaces[0].provider" is not present in the catalog.',
    );
  });
});

describe("resolveStack — missing capability fixture", () => {
  const result = resolveStack(missingCapabilityStack, catalog);

  it("fails instead of resolving partially", () => {
    expect(result._tag).toBe("Failure");
  });

  it("reports the stable KL-RES-002 diagnostic with exact identity", () => {
    if (result._tag !== "Failure") throw new Error("expected failure");
    const error = result.failure;
    expect(error._tag).toBe("UnsatisfiedCapability");
    expect(error.code).toBe("KL-RES-002");
    if (error._tag !== "UnsatisfiedCapability") return;
    expect(error.providerId).toBe("openclaw-bridge");
    expect(error.capability).toBe("persistent-plugin-directory");
    expect(error.path).toBe("spec.interfaces[0].provider");
  });
});
