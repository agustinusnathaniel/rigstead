/**
 * Mnemosyne: the v0.1 external persistent-memory service (PRD "Supported
 * memory choices").
 *
 * Mnemosyne runs as its own Docker service and binds the runtime's
 * `hermes-memory-provider` capability natively, overriding Hermes built-in
 * memory when selected.
 */
import { defineCatalogEntry } from "../catalog-entry.ts";

export const mnemosyneEntry = defineCatalogEntry({
  descriptor: {
    id: "mnemosyne",
    kind: "service",
    displayName: "Mnemosyne",
    description:
      "Persistent memory service for Hermes. Stores long-term agent memory in " +
      "a dedicated container with a named data volume.",
    status: "supported",
    configurationSchema: {
      type: "object",
      properties: {
        image: { type: "string", description: "Container image reference for the service." },
        internalPort: {
          type: "number",
          description: "Port Mnemosyne listens on inside the network.",
        },
        storageEngine: { type: "string", enum: ["sqlite"] },
      },
      required: ["image"],
    },
    providesCapabilities: ["persistent-memory"],
    requiresCapabilities: [],
    documentationReferences: [
      "https://klyro.dev/providers/mnemosyne",
      "https://klyro.dev/providers/mnemosyne#persistence",
    ],
  },
  bindings: [
    {
      id: "mnemosyne-native",
      provider: "mnemosyne",
      kind: "native",
      targetCapability: "hermes-memory-provider",
      contributes: {
        configuration: {
          image: "ghcr.io/klyro/mnemosyne:v0.1.0",
          internalPort: 8475,
          storageEngine: "sqlite",
        },
        services: ["mnemosyne"],
        environmentRequirements: [{ name: "MNEMOSYNE_LOG_LEVEL" }],
        mounts: [{ source: "mnemosyne-data", target: "/data" }],
        warnings: [
          "Mnemosyne persists long-term memory on the mnemosyne-data volume; " +
            "deleting the volume erases agent memory.",
        ],
        validationRules: [
          {
            id: "mnemosyne-requires-hermes-memory-capability",
            description:
              "Mnemosyne binds only to a runtime that supplies the hermes-memory-provider capability.",
          },
        ],
      },
    },
  ],
});
