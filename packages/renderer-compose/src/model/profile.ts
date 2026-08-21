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
 *   profiles as data; the curated v0.1 profile ships from `@klyro/catalog`
 *   (Phase 5, ADR-0005 IMP-003) and this package carries only the contract.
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
