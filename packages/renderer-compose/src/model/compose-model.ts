/**
 * Structured Compose model and its deterministic YAML serialization
 * (PRD Phase 4 deliverables; Configuration and Serialization policy).
 *
 * Determinism strategy — documented per the implementation task:
 *
 * - Compose documents are built as plain objects whose key insertion order is
 *   the canonical output order (services in plan order; per-service keys in a
 *   fixed order). Serialization preserves that order with `yaml`'s
 *   `stringify(..., { sortMapEntries: false, lineWidth: 0 })`. An explicit
 *   ordering strategy beats library default ordering, which could change
 *   across dependency upgrades.
 * - `lineWidth: 0` disables line wrapping so scalar folding can never vary;
 *   `aliasDuplicateObjects: false` plus building every mapping node with a
 *   fresh object identity prevents YAML anchors/aliases (`&a1` / `*a1`) from
 *   ever appearing, so output bytes never depend on object identity.
 * - Supporting configuration documents (integration config files) serialize
 *   with recursively SORTED keys instead — their content is a plain
 *   configuration record with no semantic key order, so alphabetical is the
 *   canonical choice (`sortMapEntries: true`).
 * - Output uses LF endings and carries no timestamps or randomness anywhere.
 *
 * This module stays environment-free: pure data -> text, no Node built-ins,
 * no platform imports. The `yaml` package is used only as a pure serializer
 * here (ADR-0003 keeps YAML parsing out of core; the renderer is the platform
 * boundary where structured YAML output is produced).
 */
import { stringify } from "yaml";

/** One `KEY: ${NAME}` environment reference inside a service. */
export interface ComposeEnvironmentReference {
  /** Environment variable name (uppercase convention enforced upstream). */
  readonly name: string;
  /** Literal interpolation expression rendered into compose (`${NAME}`). */
  readonly reference: string;
}

/** A published port mapping `host:container`. */
export interface ComposePortPublish {
  readonly host: number;
  readonly container: number;
  readonly protocol: "tcp" | "udp";
}

/** A mount rendered into a service's `volumes` list. */
export interface ComposeVolumeMount {
  /** Named volume name or relative bind-mount source path. */
  readonly source: string;
  /** Absolute container path. */
  readonly target: string;
  readonly readOnly: boolean;
}

/** One service entry of the structured Compose document. */
export interface ComposeServiceModel {
  readonly name: string;
  readonly image: string;
  readonly command?: ReadonlyArray<string>;
  readonly restart?: "no" | "always" | "on-failure" | "unless-stopped";
  readonly environment: ReadonlyArray<ComposeEnvironmentReference>;
  readonly ports: ReadonlyArray<ComposePortPublish>;
  readonly volumeMounts: ReadonlyArray<ComposeVolumeMount>;
  /** Service names this service waits for (`depends_on`). */
  readonly dependsOn: ReadonlyArray<string>;
}

/** The complete structured Compose document, pre-serialization. */
export interface ComposeDocumentModel {
  /** Compose project name (top-level `name:`); equals the stack name. */
  readonly name: string;
  /** Ordered services; runtime first, then contributed services in plan order. */
  readonly services: ReadonlyArray<ComposeServiceModel>;
  /** Explicit network every service attaches to. */
  readonly networkName: string;
  /** Top-level named volume declarations, in first-use order. */
  readonly namedVolumes: ReadonlyArray<string>;
}

/**
 * Serialize a plain value to deterministic YAML text (no trailing newline —
 * callers own final assembly). Key order is always the caller's insertion
 * order (`sortMapEntries: false`); sorted-key documents are pre-sorted by
 * {@link sortValue}. See module docs for the option rationale.
 */
function serializeYaml(value: unknown): string {
  return stringify(value, {
    sortMapEntries: false,
    lineWidth: 0,
    aliasDuplicateObjects: false,
    indent: 2,
  });
}

/**
 * Serialize the structured Compose document. Key order follows the canonical
 * insertion order established by {@link buildComposeObject}; arrays render as
 * block lists in plan order.
 */
export function serializeComposeDocument(model: ComposeDocumentModel): string {
  return serializeYaml(buildComposeObject(model));
}

/** Build the plain object emitted for compose, with canonical key order. */
function buildComposeObject(model: ComposeDocumentModel): Record<string, unknown> {
  const services: Record<string, unknown> = {};
  for (const service of model.services) {
    const entry: Record<string, unknown> = { image: service.image };
    if (service.command !== undefined) {
      entry.command = [...service.command];
    }
    if (service.restart !== undefined) {
      entry.restart = service.restart;
    }
    if (service.environment.length > 0) {
      const environment: Record<string, string> = {};
      for (const reference of service.environment) {
        environment[reference.name] = reference.reference;
      }
      entry.environment = environment;
    }
    if (service.ports.length > 0) {
      entry.ports = service.ports.map(
        (port) => `${port.host}:${port.container}${port.protocol === "udp" ? "/udp" : ""}`,
      );
    }
    if (service.volumeMounts.length > 0) {
      entry.volumes = service.volumeMounts.map((mount) =>
        mount.readOnly ? `${mount.source}:${mount.target}:ro` : `${mount.source}:${mount.target}`,
      );
    }
    entry.networks = [model.networkName];
    if (service.dependsOn.length > 0) {
      entry.depends_on = [...service.dependsOn];
    }
    services[service.name] = entry;
  }

  // Empty mappings render as `{}` (not null) so Compose reads them as valid
  // empty definitions rather than absent values. Each entry gets a FRESH
  // empty object: sharing one instance would make the serializer emit YAML
  // anchors/aliases (`&a1` / `*a1`), tying byte output to object identity.
  const networks: Record<string, Record<string, never>> = { [model.networkName]: {} };
  const volumes: Record<string, Record<string, never>> = {};
  for (const name of model.namedVolumes) {
    volumes[name] = {};
  }

  // Top-level order: name, services, networks, volumes. Empty top-level
  // volumes are omitted (a stack without persistence declares none).
  const document: Record<string, unknown> = {
    name: model.name,
    services,
  };
  document.networks = networks;
  if (model.namedVolumes.length > 0) {
    document.volumes = volumes;
  }
  return document;
}

/**
 * Serialize an integration configuration record with recursively sorted keys
 * (canonical form for content that has no semantic ordering). Deployment-only
 * keys must be stripped by the caller before reaching here.
 */
export function serializeConfigurationDocument(content: Record<string, unknown>): string {
  return serializeYaml(sortValue(content));
}

/** Recursively sort object keys; arrays keep element order. */
function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortValue);
  }
  if (typeof value === "object" && value !== null) {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      sorted[key] = sortValue((value as Record<string, unknown>)[key]);
    }
    return sorted;
  }
  return value;
}
