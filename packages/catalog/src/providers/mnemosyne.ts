/**
 * Mnemosyne: the v0.1 persistent-memory provider (PRD "Supported memory
 * choices").
 *
 * Mnemosyne is installed into a persistent side venv and registered as a
 * native Hermes memory plugin. It is not a REST sidecar: upstream explicitly
 * documents the plugin/wrapper installation path for the official image.
 */
import { defineCatalogEntry } from "#catalog-entry.ts";

export const mnemosyneEntry = defineCatalogEntry({
  descriptor: {
    id: "mnemosyne",
    kind: "service",
    displayName: "Mnemosyne",
    description:
      "Native persistent-memory plugin for Hermes, installed in the runtime's " +
      "durable data volume.",
    status: "supported",
    configurationSchema: {
      type: "object",
      properties: {
        memory: { type: "object", description: "Hermes memory-provider configuration." },
      },
    },
    providesCapabilities: ["persistent-memory"],
    requiresCapabilities: ["agent-runtime"],
    documentationReferences: [
      "https://github.com/mnemosyne-oss/mnemosyne/blob/main/docs/hermes-integration.md",
      "https://github.com/mnemosyne-oss/mnemosyne/blob/main/docs/configuration.md",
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
          memory: {
            provider: "mnemosyne",
            mnemosyne: {
              auto_sleep: true,
              sleep_threshold: 20,
            },
          },
        },
        services: ["hermes"],
        warnings: [
          "The first start downloads pinned Mnemosyne packages and local embedding support; " +
            "allow outbound package access and at least 2 GB of free memory.",
          "Mnemosyne data and its persistent plugin venv live on hermes-data; deleting the " +
            "volume erases long-term memory and requires reinstalling the plugin.",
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
