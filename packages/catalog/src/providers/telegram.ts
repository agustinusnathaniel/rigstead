/**
 * Telegram: the v0.1 chat interface integration (PRD "Supported interfaces").
 *
 * The Telegram gateway runs as its own Docker service, requires the runtime's
 * `agent-runtime` capability, and authenticates with a bot token referenced by
 * environment-variable name only — never a value (PRD "Secrets").
 */
import { defineCatalogEntry } from "../catalog-entry.ts";

export const telegramEntry = defineCatalogEntry({
  descriptor: {
    id: "telegram",
    kind: "integration",
    displayName: "Telegram",
    description:
      "Telegram bot gateway. Connects an agent runtime to Telegram through a " +
      "long-polling gateway service.",
    status: "supported",
    configurationSchema: {
      type: "object",
      properties: {
        image: { type: "string", description: "Container image reference for the gateway." },
        pollIntervalSeconds: { type: "number", minimum: 1 },
      },
      required: ["image"],
    },
    providesCapabilities: ["telegram-gateway"],
    requiresCapabilities: ["agent-runtime"],
    documentationReferences: [
      "https://klyro.dev/providers/telegram",
      "https://core.telegram.org/bots/api",
    ],
  },
  bindings: [
    {
      id: "telegram-gateway-native",
      provider: "telegram",
      kind: "native",
      targetCapability: "agent-runtime",
      contributes: {
        configuration: {
          image: "ghcr.io/klyro/telegram-gateway:v0.1.0",
          pollIntervalSeconds: 5,
        },
        services: ["telegram-gateway"],
        environmentRequirements: [{ name: "TELEGRAM_BOT_TOKEN", secret: true }],
        warnings: [
          "The bot token grants full control of the Telegram bot; keep it in the " +
            "ignored .env file and never commit it.",
        ],
        validationRules: [
          {
            id: "telegram-token-required",
            description:
              "TELEGRAM_BOT_TOKEN must be present in the deployment environment before startup.",
          },
        ],
      },
    },
  ],
});
