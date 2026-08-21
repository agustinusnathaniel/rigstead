/**
 * Deployment profile: the injectable deployment facts a `ResolvedStack` does
 * not carry.
 *
 * `ResolvedStack` is deliberately deployment-neutral (Architecture Principle
 * 8): it names providers and bindings but never container images or host port
 * publications — those are facts about HOW a provider deploys, not WHETHER it
 * fits together. The planner therefore takes a profile alongside the resolved
 * stack (PRD "Core Data Model": the plan is renderer-ready, so something must
 * supply images/ports).
 *
 * Design constraints honored here:
 * - US-07: adding a provider never requires editing the renderer. Callers pass
 *   profiles as data; this package ships only the curated v0.1 constant below.
 * - Phase 4 exit criterion: no renderer logic selects runtimes. A profile is
 *   inert data keyed by provider id; nothing in this package inspects which
 *   runtime a stack chose.
 *
 * `provider` is a plain string (not the branded `ProviderId`) because profiles
 * are caller-authored lookup tables keyed by id, not decoded catalog data.
 */
/** One port of a deployed service. */
export interface ServicePortProfile {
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
export interface ProviderDeploymentProfile {
  /** Provider id this entry describes (matches `ProviderId` spellings). */
  readonly provider: string;
  /** Docker Compose service name (kebab-case). */
  readonly service: string;
  /** Explicit container image reference; versions are pinned per PRD policy. */
  readonly image: string;
  readonly ports?: ReadonlyArray<ServicePortProfile>;
}

/**
 * Profile entries keyed by provider id for O(1) lookup. Built with explicit
 * iteration only — no Map leakage into rendered output.
 */
export interface ComposeDeploymentProfile {
  readonly entries: ReadonlyArray<ProviderDeploymentProfile>;
}

/** Look up the deployment profile of one provider id, if curated. */
export function profileEntryFor(
  profile: ComposeDeploymentProfile,
  providerId: string,
): ProviderDeploymentProfile | undefined {
  return profile.entries.find((entry) => entry.provider === providerId);
}

/**
 * Curated v0.1 Compose deployment profile (Hermes roadmap scope).
 *
 * Image versions are explicit (PRD Configuration and Serialization) and mirror
 * the versions contributed by the catalog bindings where those exist. Host
 * publication follows v0.1 policy: the agent API (8080) and the WebUI (3000)
 * are user-facing; Mnemosyne and the Telegram gateway are network-internal.
 *
 * Phase 5 note: the CLI may source this data from `@klyro/catalog` instead;
 * the planner consumes the shape above either way.
 */
export const v01ComposeDeploymentProfile: ComposeDeploymentProfile = {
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
