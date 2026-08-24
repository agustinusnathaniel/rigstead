/**
 * End-to-end resolution fixtures against the real curated v0.1 catalog
 * (PRD Phase 2 exit criteria): every advertised selection resolves with an
 * explicit tested binding, implicit supporting services are visible through
 * binding contributions, and unsupported combinations fail with stable
 * diagnostics.
 */
import { describe, expect, it } from "vite-plus/test";
import { resolveStack } from "@klyro/core/resolve";
import { canonicalJsonStringify } from "@klyro/core/schema/serialize";
import { v01Bindings, v01Descriptors } from "../src/catalog.ts";
import { builtinMemoryStack, supportedStack, telegramWithoutRuntimeStack } from "./fixtures.ts";

describe("resolveStack — full v0.1 stack against the real catalog", () => {
  const result = resolveStack(supportedStack, v01Descriptors, v01Bindings);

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

  it("populates chosen bindings for memory and both interfaces", () => {
    if (result._tag !== "Success") throw new Error("expected success");
    expect(result.success.chosenBindings.map((binding) => binding.bindingId)).toEqual([
      "mnemosyne-native",
      "telegram-gateway-native",
      "hermes-webui-native",
    ]);
  });

  it("binds every chosen binding to the Hermes runtime", () => {
    if (result._tag !== "Success") throw new Error("expected success");
    for (const binding of result.success.chosenBindings) {
      expect(binding.runtime).toBe("hermes");
    }
  });

  it("replaces built-in memory with the explicit Mnemosyne binding", () => {
    if (result._tag !== "Success") throw new Error("expected success");
    const ids = result.success.chosenBindings.map((binding) => binding.bindingId);
    expect(ids).not.toContain("hermes-builtin-memory");
  });

  it("makes implicit supporting services visible through contributions", () => {
    if (result._tag !== "Success") throw new Error("expected success");
    const services = result.success.chosenBindings.flatMap(
      (binding) => binding.contributes?.services ?? [],
    );
    expect(services).toEqual(["mnemosyne", "telegram-gateway", "hermes-webui"]);
  });

  it("surfaces required secrets by environment-variable name only", () => {
    if (result._tag !== "Success") throw new Error("expected success");
    expect(result.success.requiredSecrets).toEqual([
      { environment: "OPENROUTER_API_KEY" },
      { environment: "TELEGRAM_BOT_TOKEN" },
    ]);
  });

  it("carries persistence mounts into the resolved stack", () => {
    if (result._tag !== "Success") throw new Error("expected success");
    const mnemosyne = result.success.chosenBindings.find(
      (binding) => binding.bindingId === "mnemosyne-native",
    );
    expect(mnemosyne?.contributes?.mounts).toEqual([{ source: "mnemosyne-data", target: "/data" }]);
  });

  it("is deterministic across repeated runs", () => {
    const again = resolveStack(supportedStack, v01Descriptors, v01Bindings);
    if (again._tag !== "Success" || result._tag !== "Success") {
      throw new Error("expected both runs to succeed");
    }
    expect(canonicalJsonStringify(again.success)).toBe(canonicalJsonStringify(result.success));
  });
});

describe("resolveStack — Hermes built-in memory fallback", () => {
  const result = resolveStack(builtinMemoryStack, v01Descriptors, v01Bindings);

  it("resolves with the built-in memory self-binding", () => {
    if (result._tag !== "Success") throw new Error("expected success");
    expect(result.success.chosenBindings.map((binding) => binding.bindingId)).toEqual([
      "hermes-builtin-memory",
    ]);
    expect(result.success.chosenBindings[0]).toMatchObject({
      integration: "hermes",
      runtime: "hermes",
      targetCapability: "hermes-memory-provider",
    });
  });

  it("requires no secrets when no model or token is configured", () => {
    if (result._tag !== "Success") throw new Error("expected success");
    expect(result.success.requiredSecrets).toEqual([]);
  });
});

describe("resolveStack — unsupported combination fixture", () => {
  const result = resolveStack(telegramWithoutRuntimeStack, v01Descriptors, v01Bindings);

  it("fails instead of resolving partially", () => {
    expect(result._tag).toBe("Failure");
  });

  it("reports the stable KL-RES-002 diagnostic with exact identity", () => {
    if (result._tag !== "Failure") throw new Error("expected failure");
    const error = result.failure;
    expect(error.code).toBe("KL-RES-002");
    if (error._tag !== "UnsatisfiedCapability") return;
    expect(error.providerId).toBe("telegram");
    expect(error.capability).toBe("agent-runtime");
    expect(error.path).toBe("spec.interfaces[0].provider");
    expect(error.message).toBe(
      'Provider "telegram" requires capability "agent-runtime", ' +
        'which no selected provider supplies (path "spec.interfaces[0].provider").',
    );
  });
});
