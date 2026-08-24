/**
 * Hermes: the v0.1 agent runtime (PRD "Supported runtime").
 *
 * Hermes provides the `agent-runtime` capability and, through its built-in
 * memory backend, the `hermes-memory-provider` capability. The built-in memory
 * binding is a self-binding fallback: it applies only when no explicit memory
 * provider (Mnemosyne) binds the same capability.
 */
import { defineCatalogEntry } from "../catalog-entry.ts";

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
        image: { type: "string", description: "Container image reference for the runtime." },
        httpPort: { type: "number", description: "HTTP port exposing the agent API." },
        logLevel: { type: "string", enum: ["debug", "info", "warn", "error"] },
      },
      required: ["image"],
    },
    providesCapabilities: ["agent-runtime", "hermes-memory-provider"],
    requiresCapabilities: [],
    documentationReferences: [
      "https://klyro.dev/providers/hermes",
      "https://klyro.dev/providers/hermes#memory-backends",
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
          memoryBackend: "builtin",
          storagePath: "/data/memory",
        },
        services: ["hermes"],
        mounts: [{ source: "hermes-data", target: "/data" }],
        warnings: [
          "Hermes built-in memory stores conversation state on the hermes-data volume; " +
            "deleting the volume erases agent memory, and switching to Mnemosyne later " +
            "does not migrate built-in memory contents.",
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
