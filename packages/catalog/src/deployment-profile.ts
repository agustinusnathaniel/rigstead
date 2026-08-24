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
 * Host publication follows the official Hermes topology: the gateway API
 * (8642) and dashboard (9119) are user-facing only when the WebUI is selected;
 * Mnemosyne and Telegram remain native integrations on the Hermes service.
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

export interface CatalogServiceEnvironmentProfile {
  readonly name: string;
  readonly value: string;
}

export interface CatalogServiceMountProfile {
  readonly source: string;
  readonly target: string;
  readonly readOnly?: boolean;
}

export interface CatalogServiceConfigurationProfile {
  readonly path: string;
  readonly target: string;
  readonly format: "yaml" | "json" | "env" | "text";
  readonly readOnly?: boolean;
  readonly defaults?: Readonly<Record<string, unknown>>;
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
  readonly command?: ReadonlyArray<string>;
  readonly commandOverride?: ReadonlyArray<string>;
  readonly restart?: "no" | "always" | "on-failure" | "unless-stopped";
  readonly environment?: ReadonlyArray<CatalogServiceEnvironmentProfile>;
  readonly mounts?: ReadonlyArray<CatalogServiceMountProfile>;
  readonly configuration?: CatalogServiceConfigurationProfile;
  readonly operationalNotes?: ReadonlyArray<string>;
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
      image:
        "nousresearch/hermes-agent:v2026.8.18@sha256:22e37bb4ed1b0f50cb6bd991dca7ecacd6c9f29df9b4a20fc989d32bc763ccf6",
      command: ["gateway", "run"],
      restart: "unless-stopped",
      mounts: [{ source: "hermes-data", target: "/opt/data" }],
      configuration: {
        path: "config/hermes/config.yaml",
        target: "/opt/data/config.yaml",
        format: "yaml",
        defaults: {
          memory: {
            memory_enabled: true,
            user_profile_enabled: true,
          },
          tool_loop_guardrails: {
            hard_stop_enabled: true,
          },
        },
      },
      operationalNotes: [
        "Hermes configuration, credentials, sessions, skills, and memory live on the " +
          "hermes-data volume. Back it up; deleting the volume permanently removes agent state.",
      ],
    },
    {
      provider: "mnemosyne",
      service: "hermes",
      image:
        "nousresearch/hermes-agent:v2026.8.18@sha256:22e37bb4ed1b0f50cb6bd991dca7ecacd6c9f29df9b4a20fc989d32bc763ccf6",
      commandOverride: [
        "/bin/sh",
        "-lc",
        [
          "set -eu",
          'VENV="/opt/data/venvs/mnemosyne"',
          'if [ ! -x "$$VENV/bin/python" ] || ! "$$VENV/bin/python" -c \'import importlib.metadata as m; raise SystemExit(0 if m.version("mnemosyne-memory") == "3.15.1" and m.version("mnemosyne-hermes") == "0.5.0" else 1)\'; then',
          '  /opt/hermes/.venv/bin/python -m venv "$$VENV"',
          '  "$$VENV/bin/python" -m pip install --disable-pip-version-check --upgrade "mnemosyne-memory[embeddings]==3.15.1" "mnemosyne-hermes==0.5.0"',
          "fi",
          'if [ ! -f "/opt/data/plugins/mnemosyne/mnemosyne-wrapper.json" ]; then',
          '  HERMES_HOME=/opt/data "$$VENV/bin/mnemosyne-hermes" install --mode wrapper --python "$$VENV/bin/python"',
          "fi",
          'HERMES_HOME=/opt/data "$$VENV/bin/mnemosyne-hermes" status',
          "exec hermes gateway run",
        ].join("\n"),
      ],
      environment: [
        { name: "MNEMOSYNE_HOST_LLM_ENABLED", value: "true" },
        { name: "MNEMOSYNE_LLM_ENABLED", value: "true" },
      ],
    },
    {
      provider: "telegram",
      service: "hermes",
      image:
        "nousresearch/hermes-agent:v2026.8.18@sha256:22e37bb4ed1b0f50cb6bd991dca7ecacd6c9f29df9b4a20fc989d32bc763ccf6",
    },
    {
      provider: "hermes-webui",
      service: "hermes",
      image:
        "nousresearch/hermes-agent:v2026.8.18@sha256:22e37bb4ed1b0f50cb6bd991dca7ecacd6c9f29df9b4a20fc989d32bc763ccf6",
      ports: [
        { container: 8642, host: 8642 },
        { container: 9119, host: 9119 },
      ],
      environment: [
        { name: "API_SERVER_ENABLED", value: "true" },
        { name: "API_SERVER_HOST", value: "0.0.0.0" },
        { name: "HERMES_DASHBOARD", value: "1" },
        { name: "HERMES_DASHBOARD_HOST", value: "0.0.0.0" },
      ],
    },
  ],
};
