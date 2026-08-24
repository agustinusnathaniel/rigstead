/**
 * Hermes WebUI: the v0.1 web interface integration (PRD "Supported
 * interfaces").
 *
 * The WebUI runs as its own Docker service, requires the runtime's
 * `agent-runtime` capability plus Hermes-compatible memory
 * (`hermes-memory-provider`), and depends on the runtime service being up.
 */
import { defineCatalogEntry } from "../catalog-entry.ts";

export const hermesWebuiEntry = defineCatalogEntry({
  descriptor: {
    id: "hermes-webui",
    kind: "integration",
    displayName: "Hermes WebUI",
    description:
      "Hermes-compatible web interface. Serves a browser UI backed by the " +
      "runtime's HTTP agent API.",
    status: "supported",
    configurationSchema: {
      type: "object",
      properties: {
        image: { type: "string", description: "Container image reference for the WebUI." },
        port: { type: "number", description: "Host-facing port the UI is served on." },
        apiBaseUrl: { type: "string", description: "Runtime agent API base URL." },
      },
      required: ["image"],
    },
    providesCapabilities: ["http-agent-api"],
    requiresCapabilities: ["agent-runtime", "hermes-memory-provider"],
    documentationReferences: [
      "https://klyro.dev/providers/hermes-webui",
      "https://klyro.dev/providers/hermes#http-api",
    ],
  },
  bindings: [
    {
      id: "hermes-webui-native",
      provider: "hermes-webui",
      kind: "native",
      targetCapability: "agent-runtime",
      contributes: {
        dependencies: ["hermes"],
        configuration: {
          image: "ghcr.io/klyro/hermes-webui:v0.1.0",
          port: 3000,
          apiBaseUrl: "http://hermes:8080",
        },
        services: ["hermes-webui"],
        mounts: [
          { source: "./config/integrations/hermes-webui", target: "/config", readOnly: true },
        ],
        warnings: [
          "The WebUI has no built-in authentication; expose port 3000 only on trusted " +
            "networks or behind an authenticating proxy.",
        ],
        validationRules: [
          {
            id: "hermes-webui-requires-http-agent-api",
            description: "The WebUI binds only to a runtime exposing the Hermes HTTP agent API.",
          },
        ],
      },
    },
  ],
});
