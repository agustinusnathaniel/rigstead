/**
 * Curated v0.1 Compose deployment profile (PRD Phase 5 / ADR-0005 IMP-003).
 *
 * Deployment profiles are the injectable deployment facts a `ResolvedStack`
 * does not carry: container images and port publications are facts about HOW
 * a provider deploys, not WHETHER it fits together. Per the PRD's curation
 * model, the shipped v0.1 facts live WITH the curated catalog so the CLI has
 * one source for everything curated (descriptors, bindings, deployment
 * facts); the planner consumes them structurally.
 *
 * The interfaces below are a deliberate structural mirror of
 * `@klyro/renderer-compose/model/profile` (`ComposeDeploymentProfile`):
 * `@klyro/catalog` depends on `@klyro/core` only (PRD dependency direction),
 * so compatibility with the planner's contract is pinned where the two are
 * composed — the CLI assigns this value to the planner-facing type at
 * compile time — rather than by adding a package edge.
 *
 * Image versions are explicit (PRD Configuration and Serialization) and
 * mirror the versions contributed by the catalog bindings where those exist.
 * Host publication follows v0.1 policy: the agent API (8080) and the WebUI
 * (3000) are user-facing; Mnemosyne and the Telegram gateway stay
 * network-internal.
 */

/** One port of a deployed service. */
export interface CatalogServicePortProfile {
  /** Port the process listens on inside the container. */
  readonly container: number;
  /**
   * Host port to publish. Omitted ports stay internal: containers on the
   * shared network still reach them by service name.
   */
  readonly host?: number;
  /** Defaults to `"tcp"`. */
  readonly protocol?: "tcp" | "udp";
}

/** Deployment facts for one provider that materializes as a service. */
export interface CatalogProviderDeploymentProfile {
  /** Provider id this entry describes (matches `ProviderId` spellings). */
  readonly provider: string;
  /** Docker Compose service name (kebab-case). */
  readonly service: string;
  /** Explicit container image reference; versions are pinned per PRD policy. */
  readonly image: string;
  readonly ports?: ReadonlyArray<CatalogServicePortProfile>;
}

/**
 * Profile entries keyed by provider id for O(1) lookup. Structurally
 * identical to the renderer's `ComposeDeploymentProfile`.
 */
export interface CatalogComposeDeploymentProfile {
  readonly entries: ReadonlyArray<CatalogProviderDeploymentProfile>;
}

/**
 * The curated v0.1 Compose deployment profile (Hermes roadmap scope),
 * sourced by the CLI and handed to the Compose planner.
 */
export const v01ComposeDeploymentProfile: CatalogComposeDeploymentProfile = {
  entries: [
    {
      provider: "hermes",
      service: "hermes",
      image: "ghcr.io/klyro/hermes:v0.1.0",
      ports: [{ container: 8080, host: 8080 }],
    },
    {
      provider: "mnemosyne",
      service: "mnemosyne",
      image: "ghcr.io/klyro/mnemosyne:v0.1.0",
    },
    {
      provider: "telegram",
      service: "telegram-gateway",
      image: "ghcr.io/klyro/telegram-gateway:v0.1.0",
    },
    {
      provider: "hermes-webui",
      service: "hermes-webui",
      image: "ghcr.io/klyro/hermes-webui:v0.1.0",
      ports: [{ container: 3000, host: 3000 }],
    },
  ],
};
