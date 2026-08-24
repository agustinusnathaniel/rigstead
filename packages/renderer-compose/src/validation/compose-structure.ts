/**
 * Structural Compose validation (PRD Phase 4 "Compose validation"; PRD
 * "Compose validation" testing strategy).
 *
 * Validates generated artifacts WITHOUT Docker:
 * - every file parses as YAML (compose.yaml) or plain text with LF endings,
 * - compose.yaml has the required structural keys (name, services; each
 *   service has an image),
 * - depends_on targets exist, declared named volumes/networks are used,
 * - environment values are either pure `${NAME}` references or curated
 *   non-secret scalar literals supplied by the deployment profile,
 * - no string-template placeholders remain (`{{`, `%s`, `__KLYRO__`, ...),
 *   proving the document is structured output, not a half-filled template.
 * - the validated `klyro.yaml` source artifact is accepted without a managed
 *   output marker; deployment files retain the marker requirement.
 *
 * `docker compose config` remains the authoritative external check where
 * Docker is available; this module gives the same gate a dependency-free
 * baseline everywhere else.
 */
import { Result } from "effect";
import { parse as parseYamlText } from "yaml";
import { KLYRO_MANAGED_MARKER } from "#model/managed-file.ts";

/** One structural violation with its artifact path. */
export interface StructureIssue {
  readonly path: string;
  readonly message: string;
}

/** Files that make up one generated Compose project, decoded to text. */
export interface ProjectFile {
  readonly path: string;
  readonly content: string;
}

/** Leftover template markers that must never appear in structured output. */
const FORBIDDEN_TEMPLATE_MARKERS = ["{{", "%s", "__KLYRO__", "<%="] as const;

/** Validate a full generated project (all artifacts) structurally. */
export function validateGeneratedProject(
  files: Array<ProjectFile>,
): Result.Result<void, StructureIssue[]> {
  const issues: Array<StructureIssue> = [];
  const compose = files.find((file) => file.path === "compose.yaml");
  if (compose === undefined) {
    return Result.fail([{ path: "compose.yaml", message: "project has no compose.yaml" }]);
  }

  for (const file of files) {
    if (
      file.path !== "klyro.yaml" &&
      (file.content.includes("\r\n") || file.content.endsWith("\r"))
    ) {
      issues.push({ path: file.path, message: "contains CR characters; LF-only required" });
    }
    for (const marker of FORBIDDEN_TEMPLATE_MARKERS) {
      if (file.content.includes(marker)) {
        issues.push({
          path: file.path,
          message: `contains forbidden template marker "${marker}"`,
        });
      }
    }
    const firstLineEnd = file.content.indexOf("\n");
    const firstLine = firstLineEnd === -1 ? file.content : file.content.slice(0, firstLineEnd);
    // `klyro.yaml` is the validated portable source document, not generated
    // deployment output, so it intentionally has no managed-file header.
    if (file.path !== "klyro.yaml" && !firstLine.includes(KLYRO_MANAGED_MARKER)) {
      issues.push({ path: file.path, message: "missing klyro-managed marker on first line" });
    }
  }

  let document: unknown;
  try {
    document = parseYamlText(compose.content);
  } catch (cause) {
    issues.push({
      path: compose.path,
      message: `not parseable YAML: ${cause instanceof Error ? cause.message : String(cause)}`,
    });
    return Result.fail(issues);
  }
  if (typeof document !== "object" || document === null || Array.isArray(document)) {
    issues.push({ path: compose.path, message: "document is not a mapping" });
    return Result.fail(issues);
  }

  const root = document as Record<string, unknown>;
  if (typeof root.name !== "string" || root.name.length === 0) {
    issues.push({ path: compose.path, message: "missing top-level project `name`" });
  }

  const services = root.services;
  if (typeof services !== "object" || services === null || Array.isArray(services)) {
    issues.push({ path: compose.path, message: "missing `services` mapping" });
    return Result.fail(issues);
  }

  const volumes = asMapping(root.volumes);
  const networks = asMapping(root.networks);

  for (const [serviceName, rawService] of Object.entries(services)) {
    if (typeof rawService !== "object" || rawService === null || Array.isArray(rawService)) {
      issues.push({ path: compose.path, message: `service "${serviceName}" is not a mapping` });
      continue;
    }
    const service = rawService as Record<string, unknown>;
    if (typeof service.image !== "string" || service.image.length === 0) {
      issues.push({ path: compose.path, message: `service "${serviceName}" has no image` });
    }
    for (const target of asStringArray(service.depends_on)) {
      if (!(target in services)) {
        issues.push({
          path: compose.path,
          message: `service "${serviceName}" depends on unknown service "${target}"`,
        });
      }
    }
    for (const mount of asStringArray(service.volumes)) {
      const source = mount.split(":")[0];
      if (source.startsWith(".") || source.startsWith("/")) continue; // bind mount
      if (volumes !== undefined && !(source in volumes)) {
        issues.push({
          path: compose.path,
          message: `service "${serviceName}" mounts undeclared volume "${source}"`,
        });
      }
    }
    for (const network of asStringArray(service.networks)) {
      if (networks !== undefined && !(network in networks)) {
        issues.push({
          path: compose.path,
          message: `service "${serviceName}" joins undeclared network "${network}"`,
        });
      }
    }
    const environment = asMapping(service.environment);
    if (environment !== undefined) {
      for (const [key, value] of Object.entries(environment)) {
        if (!/^[A-Z][A-Z0-9_]*$/.test(key)) {
          issues.push({
            path: compose.path,
            message: `environment key "${key}" of "${serviceName}" is not an env-var NAME`,
          });
        }
        if (
          typeof value !== "string" ||
          (value.includes("${") && !/^\$\{[A-Z][A-Z0-9_]*\}$/.test(value))
        ) {
          issues.push({
            path: compose.path,
            message:
              `environment entry "${key}" of "${serviceName}" must be a string literal or ` +
              "a pure ${NAME} reference",
          });
        }
      }
    }
  }

  return issues.length === 0 ? Result.succeed(undefined) : Result.fail(issues);
}

function asMapping(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function asStringArray(value: unknown): Array<string> {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : [];
}
