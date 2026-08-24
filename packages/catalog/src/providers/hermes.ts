/**
 * Hermes: the v0.1 agent runtime (PRD "Supported runtime").
 *
 * Hermes provides the `agent-runtime` capability and, through its built-in
 * memory backend, the `hermes-memory-provider` capability. The built-in memory
 * binding is a self-binding fallback: it applies only when no explicit memory
 * provider (Mnemosyne) binds the same capability.
 */
import { defineCatalogEntry } from "#catalog-entry.ts";

export const hermesEntry = defineCatalogEntry({
  descriptor: {
    id: "hermes",
    kind: "runtime",
    displayName: "Hermes",
    description:
      "Self-hostable agent runtime. Provides the agent execution environment " +
      "and a built-in conversation-memory backend.",
    status: "supported",
    configurationSchema: {
      type: "object",
      properties: {
        memory: { type: "object", description: "Hermes memory configuration." },
        tool_loop_guardrails: {
          type: "object",
          description: "Circuit-breaker settings for unattended gateway sessions.",
        },
      },
    },
    providesCapabilities: ["agent-runtime", "hermes-memory-provider"],
    requiresCapabilities: [],
    documentationReferences: [
      "https://github.com/NousResearch/hermes-agent/blob/main/website/docs/user-guide/docker.md",
      "https://github.com/NousResearch/hermes-agent/blob/main/website/docs/user-guide/features/memory-providers.md",
    ],
  },
  bindings: [
    {
      id: "hermes-builtin-memory",
      provider: "hermes",
      kind: "native",
      targetCapability: "hermes-memory-provider",
      contributes: {
        configuration: {
          memory: {
            memory_enabled: true,
            user_profile_enabled: true,
          },
          tool_loop_guardrails: {
            hard_stop_enabled: true,
          },
        },
        services: ["hermes"],
        warnings: [
          "Hermes stores configuration, sessions, credentials, skills, and built-in memory " +
            "on the hermes-data volume; deleting that volume permanently removes agent state.",
        ],
        validationRules: [
          {
            id: "hermes-builtin-memory-single-instance",
            description:
              "The built-in memory backend supports exactly one runtime instance per volume.",
          },
        ],
      },
    },
  ],
});
