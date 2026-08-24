import { describe, expect, it } from "vite-plus/test";
import { ArtifactSet } from "#schema/artifact-set.ts";
import { Binding } from "#schema/binding.ts";
import { DeploymentPlan } from "#schema/deployment-plan.ts";
import { decodeUnknownResult, encodeResult, formatIssueMessage } from "#schema/parse.ts";
import { ProviderDescriptor } from "#schema/provider.ts";
import { ResolvedStack } from "#schema/resolved-stack.ts";
import { canonicalJsonStringify } from "#schema/serialize.ts";
import { StackSpec } from "#schema/stack-spec.ts";

const strictDecode = decodeUnknownResult(StackSpec);

const validSpecInput = {
  apiVersion: "klyro.dev/v1alpha1",
  kind: "AgentStack",
  metadata: { name: "personal-agent" },
  spec: {
    runtime: { provider: "hermes" },
    memory: { provider: "mnemosyne" },
    interfaces: [{ provider: "telegram" }, { provider: "hermes-webui" }],
    model: {
      provider: "openrouter",
      model: "anthropic/example-model",
      credential: { environment: "OPENROUTER_API_KEY" },
    },
    deployment: { renderer: "compose" },
  },
};

const issuePaths = (issue: unknown): Array<string> => {
  const paths: Array<string> = [];
  const walk = (node: any, prefix: Array<string>): void => {
    if (Array.isArray(node)) {
      node.forEach((child) => walk(child, prefix));
      return;
    }
    if (node && typeof node === "object") {
      const nextPrefix = Array.isArray(node.path) ? [...prefix, ...node.path.map(String)] : prefix;
      if (nextPrefix.length > 0 && nextPrefix.length > prefix.length) {
        paths.push(nextPrefix.join("."));
      }
      Object.values(node).forEach((value) => {
        if (value && typeof value === "object") walk(value, nextPrefix);
      });
    }
  };
  walk(issue, []);
  return paths;
};

describe("StackSpec", () => {
  it("decodes the illustrative PRD specification", () => {
    const result = strictDecode(validSpecInput);
    if (result._tag !== "Success") throw new Error(formatIssueMessage(result.failure));
    expect(result.success.spec.runtime.provider).toBe("hermes");
    expect(result.success.spec.interfaces).toHaveLength(2);
  });

  it("rejects unknown fields with the offending path", () => {
    const input = {
      ...validSpecInput,
      spec: { ...validSpecInput.spec, runtimes: { provider: "hermes" } },
    };
    const result = strictDecode(input);
    expect(result._tag).toBe("Failure");
    if (result._tag === "Failure") {
      expect(issuePaths(result.failure)).toContain("spec.runtimes");
    }
  });

  it("rejects misspelled nested fields", () => {
    const input = {
      ...validSpecInput,
      metadata: { name: "personal-agent", extra: true },
    };
    const result = strictDecode(input);
    expect(result._tag).toBe("Failure");
    if (result._tag === "Failure") {
      expect(issuePaths(result.failure)).toContain("metadata.extra");
    }
  });

  it("reports stable paths for missing required fields", () => {
    const input = {
      apiVersion: "klyro.dev/v1alpha1",
      kind: "AgentStack",
      metadata: { name: "personal-agent" },
      spec: {
        interfaces: [],
        deployment: { renderer: "compose" },
      },
    };
    const result = strictDecode(input);
    expect(result._tag).toBe("Failure");
    if (result._tag === "Failure") {
      const paths = issuePaths(result.failure);
      expect(paths).toContain("spec.runtime");
    }
  });

  it("rejects unsupported specification versions", () => {
    const input = { ...validSpecInput, apiVersion: "klyro.dev/v1alpha2" };
    const result = strictDecode(input);
    expect(result._tag).toBe("Failure");
    if (result._tag === "Failure") {
      expect(issuePaths(result.failure)).toContain("apiVersion");
    }
  });

  it("rejects invalid identifiers and secret references", () => {
    const badProvider = structuredClone(validSpecInput) as typeof validSpecInput;
    badProvider.spec.runtime.provider = "Hermes!";
    expect(strictDecode(badProvider)._tag).toBe("Failure");

    const badCredential = structuredClone(validSpecInput) as typeof validSpecInput;
    badCredential.spec.model!.credential.environment = "openrouter-key";
    expect(strictDecode(badCredential)._tag).toBe("Failure");
  });

  it("round-trips through the portable representation losslessly", () => {
    const decoded = strictDecode(validSpecInput);
    if (decoded._tag !== "Success") throw new Error(formatIssueMessage(decoded.failure));
    const encoded = encodeResult(StackSpec)(decoded.success);
    if (encoded._tag !== "Success") throw new Error(formatIssueMessage(encoded.failure));
    expect(encoded.success).toEqual(validSpecInput);
  });

  it("serializes canonically regardless of key order", () => {
    const reordered = {
      spec: validSpecInput.spec,
      metadata: validSpecInput.metadata,
      kind: validSpecInput.kind,
      apiVersion: validSpecInput.apiVersion,
    };
    expect(canonicalJsonStringify(reordered)).toBe(canonicalJsonStringify(validSpecInput));
  });
});

describe("ProviderDescriptor", () => {
  const descriptor = {
    id: "hermes",
    kind: "runtime",
    displayName: "Hermes",
    description: "Agent runtime.",
    status: "supported",
    providesCapabilities: ["agent-runtime", "hermes-memory-provider"],
    requiresCapabilities: [],
    documentationReferences: ["https://klyro.dev/providers/hermes"],
  };

  it("decodes a valid descriptor", () => {
    const result = decodeUnknownResult(ProviderDescriptor)(descriptor);
    expect(result._tag).toBe("Success");
  });

  it("rejects unknown status literals with a stable error", () => {
    const result = decodeUnknownResult(ProviderDescriptor)({ ...descriptor, status: "archived" });
    expect(result._tag).toBe("Failure");
    if (result._tag === "Failure") {
      expect(issuePaths(result.failure)).toContain("status");
      expect(formatIssueMessage(result.failure)).toContain(
        'Expected "experimental" | "supported" | "deprecated"',
      );
    }
  });

  it("rejects unknown fields and invalid capability names", () => {
    expect(decodeUnknownResult(ProviderDescriptor)({ ...descriptor, version: 2 })._tag).toBe(
      "Failure",
    );
    expect(
      decodeUnknownResult(ProviderDescriptor)({
        ...descriptor,
        providesCapabilities: ["Agent Runtime"],
      })._tag,
    ).toBe("Failure");
  });
});

describe("Binding", () => {
  const binding = {
    id: "mnemosyne-native",
    provider: "mnemosyne",
    kind: "native",
    targetCapability: "hermes-memory-provider",
    contributes: {
      dependencies: ["mnemosyne"],
      environmentRequirements: [{ name: "MNEMOSYNE_URL" }],
      warnings: ["Requires the Mnemosyne service on the same network."],
    },
  };

  it("decodes a valid binding with contributions", () => {
    const result = decodeUnknownResult(Binding)(binding);
    expect(result._tag).toBe("Success");
  });

  it("rejects unknown binding kinds", () => {
    expect(decodeUnknownResult(Binding)({ ...binding, kind: "plugin" })._tag).toBe("Failure");
  });
});

describe("ResolvedStack", () => {
  it("round-trips a resolved stack", () => {
    const input = {
      stackName: "personal-agent",
      selectedProviders: ["hermes", "mnemosyne"],
      chosenBindings: [
        {
          integration: "mnemosyne",
          runtime: "hermes",
          targetCapability: "hermes-memory-provider",
          bindingId: "mnemosyne-native",
        },
      ],
      transitiveDependencies: [],
      normalizedConfiguration: { hermes: { logLevel: "info" } },
      requiredSecrets: [{ environment: "OPENROUTER_API_KEY" }],
      warnings: [],
      unresolvedConflicts: [],
    };
    const decoded = decodeUnknownResult(ResolvedStack)(input);
    expect(decoded._tag).toBe("Success");
    if (decoded._tag === "Success") {
      const encoded = encodeResult(ResolvedStack)(decoded.success);
      expect(encoded._tag).toBe("Success");
      if (encoded._tag === "Success") expect(encoded.success).toEqual(input);
    }
  });
});

describe("DeploymentPlan", () => {
  it("rejects out-of-range ports and unsafe paths", () => {
    const base = {
      stackName: "personal-agent",
      logicalServices: [{ name: "agent", provider: "hermes" }],
      configurationDocuments: [],
      environmentReferences: [{ name: "OPENROUTER_API_KEY", secret: true }],
      networks: [{ name: "klyro-net" }],
      volumes: [{ name: "memory", mountPoint: "/data" }],
      ports: [{ host: 8080, container: 8080, protocol: "tcp" }],
      startupRelationships: [],
      artifactIntents: [{ path: "compose.yaml", generator: "renderer-compose" }],
      warnings: [],
    };
    expect(decodeUnknownResult(DeploymentPlan)(base)._tag).toBe("Success");

    const badPort = structuredClone(base);
    (badPort.ports[0] as { host: number }).host = 70000;
    expect(decodeUnknownResult(DeploymentPlan)(badPort)._tag).toBe("Failure");

    const badPath = structuredClone(base);
    (badPath.artifactIntents[0] as { path: string }).path = "../escape/compose.yaml";
    expect(decodeUnknownResult(DeploymentPlan)(badPath)._tag).toBe("Failure");

    const secretWithLiteral = structuredClone(base);
    (secretWithLiteral.environmentReferences[0] as { value?: string }).value = "LIVE-SECRET";
    expect(decodeUnknownResult(DeploymentPlan)(secretWithLiteral)._tag).toBe("Failure");
  });
});

describe("ArtifactSet", () => {
  it("preserves artifact order through a round-trip", () => {
    const input = {
      artifacts: [
        { path: "compose.yaml", content: "c2VydmljZXM6" },
        { path: ".env.example", content: "" },
        { path: "README.md", content: "a2x5cm8=" },
      ],
    };
    const decoded = decodeUnknownResult(ArtifactSet)(input);
    expect(decoded._tag).toBe("Success");
    if (decoded._tag === "Success") {
      expect(decoded.success.artifacts.map((artifact) => artifact.path)).toEqual([
        "compose.yaml",
        ".env.example",
        "README.md",
      ]);
    }
  });

  it("rejects non-base64 content", () => {
    const result = decodeUnknownResult(ArtifactSet)({
      artifacts: [{ path: "compose.yaml", content: "not base64!!" }],
    });
    expect(result._tag).toBe("Failure");
  });
});
