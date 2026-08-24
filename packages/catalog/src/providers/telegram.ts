/**
 * Telegram: the v0.1 chat interface integration (PRD "Supported interfaces").
 *
 * Telegram is a native Hermes gateway channel. It requires the runtime's
 * `agent-runtime` capability and authenticates with a bot token referenced by
 * environment-variable name only — never a value (PRD "Secrets").
 */
import { defineCatalogEntry } from "#catalog-entry.ts";

export const telegramEntry = defineCatalogEntry({
  descriptor: {
    id: "telegram",
    kind: "integration",
    displayName: "Telegram",
    description: "Native Hermes Telegram bot channel for private and group conversations.",
    status: "supported",
    configurationSchema: {
      type: "object",
      properties: {},
    },
    providesCapabilities: ["telegram-gateway"],
    requiresCapabilities: ["agent-runtime"],
    documentationReferences: [
      "https://github.com/NousResearch/hermes-agent/blob/main/website/docs/user-guide/messaging/telegram.md",
      "https://github.com/NousResearch/hermes-agent/blob/main/website/docs/reference/environment-variables.md",
    ],
  },
  bindings: [
    {
      id: "telegram-gateway-native",
      provider: "telegram",
      kind: "native",
      targetCapability: "agent-runtime",
      contributes: {
        services: ["hermes"],
        environmentRequirements: [
          { name: "TELEGRAM_BOT_TOKEN", secret: true },
          { name: "TELEGRAM_ALLOWED_USERS" },
        ],
        warnings: [
          "The bot token grants full control of the Telegram bot; keep it in the " +
            "ignored .env file and never commit it.",
          "TELEGRAM_ALLOWED_USERS must contain trusted numeric Telegram user IDs; never use " +
            "a wildcard for an internet-reachable bot.",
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
