/**
 * Hermes WebUI: the v0.1 web interface integration (PRD "Supported
 * interfaces").
 *
 * The WebUI is Hermes' built-in supervised dashboard, enabled in the same
 * container as the gateway. A non-loopback bind engages Hermes' fail-closed
 * authentication gate, so the curated binding requires explicit credentials.
 */
import { defineCatalogEntry } from "#catalog-entry.ts";

export const hermesWebuiEntry = defineCatalogEntry({
  descriptor: {
    id: "hermes-webui",
    kind: "integration",
    displayName: "Hermes WebUI",
    description: "Built-in Hermes dashboard for configuration, sessions, credentials, and chat.",
    status: "supported",
    configurationSchema: {
      type: "object",
      properties: {},
    },
    providesCapabilities: ["http-agent-api"],
    requiresCapabilities: ["agent-runtime", "hermes-memory-provider"],
    documentationReferences: [
      "https://github.com/NousResearch/hermes-agent/blob/main/website/docs/user-guide/docker.md#running-the-dashboard",
      "https://github.com/NousResearch/hermes-agent/blob/main/website/docs/user-guide/features/web-dashboard.md#authentication-gated-mode",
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
        services: ["hermes"],
        environmentRequirements: [
          { name: "HERMES_DASHBOARD_BASIC_AUTH_USERNAME" },
          { name: "HERMES_DASHBOARD_BASIC_AUTH_PASSWORD", secret: true },
          { name: "HERMES_DASHBOARD_BASIC_AUTH_SECRET", secret: true },
          { name: "API_SERVER_KEY", secret: true },
        ],
        warnings: [
          "The generated dashboard uses Hermes' username/password gate and is intended for " +
            "a trusted LAN or VPN. Use Hermes' OAuth provider before exposing it publicly.",
          "Set HERMES_DASHBOARD_BASIC_AUTH_SECRET to at least 32 random bytes (for example, " +
            "generate it with `openssl rand -base64 32`) so login sessions survive restarts.",
          "Set API_SERVER_KEY to at least 8 random characters (for example, generate it with " +
            "`openssl rand -hex 32`) before exposing port 8642.",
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
