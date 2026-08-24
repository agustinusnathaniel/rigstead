/**
 * OpenRouter: the v0.1 model-provider configuration (PRD "Model
 * configuration").
 *
 * OpenRouter is an external hosted model API, not a deployed service: it
 * contributes configuration only — no bindings, no services, no mounts. The
 * API key is represented strictly as an environment-variable reference
 * (`credential.environment`, e.g. OPENROUTER_API_KEY); secret values never
 * appear in a specification (PRD "Secrets").
 */
import { defineCatalogEntry } from "../catalog-entry.ts";

export const openrouterEntry = defineCatalogEntry({
  descriptor: {
    id: "openrouter",
    kind: "service",
    displayName: "OpenRouter",
    description:
      "External hosted model API used as Hermes' model provider. " +
      "Configuration-only: credentials are referenced by environment-variable name.",
    status: "supported",
    configurationSchema: {
      type: "object",
      properties: {
        model: { type: "string", description: "Model identifier routed through OpenRouter." },
        credential: {
          type: "object",
          properties: {
            environment: {
              type: "string",
              description: "Name of the environment variable holding the API key.",
            },
          },
          required: ["environment"],
        },
      },
      required: ["model", "credential"],
    },
    providesCapabilities: ["model-access"],
    requiresCapabilities: [],
    documentationReferences: ["https://openrouter.ai/docs"],
  },
});
