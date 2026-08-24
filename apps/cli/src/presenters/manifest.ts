/**
 * Presenters for the AD-021 artifact manifest and generation results.
 *
 * Byte-stability contract: every byte of `plan` output derives from
 * deterministic pipeline data — no timestamps, no ambient width, no ANSI
 * color, canonical ordering inherited from the plan/artifact arrays. The
 * human table and the JSON document are two renderings of the same
 * manifest; JSON is emitted without any terminal decoration.
 */
import type { DeploymentPlan } from "@klyro/core/schema/deployment-plan";
import type { ResolvedStack } from "@klyro/core/schema/resolved-stack";
import type { PlannedArtifactManifestEntry } from "@klyro/platform-node/filesystem/artifact-plan";

const ACTION_COLUMN_WIDTH = 10;

function formatArtifactAction(artifact: PlannedArtifactManifestEntry): string {
  if (artifact.action !== "overwrite") {
    return `${artifact.action.padEnd(ACTION_COLUMN_WIDTH)}${artifact.path}`;
  }
  const policyHint = artifact.owned ? "managed; --overwrite-owned" : "foreign; --force";
  return `${artifact.action.padEnd(ACTION_COLUMN_WIDTH)}${artifact.path} [${policyHint}]`;
}

/** Data shared by both presenters (human + JSON). */
export interface PlanSummaryData {
  readonly stackName: string;
  readonly plan: DeploymentPlan;
  readonly stack: ResolvedStack;
  readonly outDir: string;
  readonly artifacts: ReadonlyArray<PlannedArtifactManifestEntry>;
}

function formatEnvironmentVariables(plan: DeploymentPlan): string {
  if (plan.environmentReferences.length === 0) {
    return "environment variables: none";
  }
  const names = plan.environmentReferences
    .map((reference) => (reference.secret ? `${reference.name} (secret)` : reference.name))
    .join(", ");
  return `environment variables (${plan.environmentReferences.length}): ${names}`;
}

/** One compact line per chosen binding, in the resolver's canonical order. */
function bindingLines(stack: ResolvedStack): Array<string> {
  return stack.chosenBindings.map(
    (binding) => `  ${binding.bindingId} -> ${binding.targetCapability} (${binding.integration})`,
  );
}

/**
 * Human-readable plan: topology summary first (US-04), then the per-artifact
 * manifest, then unified diffs verbatim for anything that would change.
 */
export function renderPlanHuman(data: PlanSummaryData): string {
  const lines: Array<string> = [];
  lines.push(`plan: ${data.stackName}`);
  lines.push(
    `services (${data.plan.logicalServices.length}): ${data.plan.logicalServices.map((service) => service.name).join(", ") || "none"}`,
  );
  // US-04: the plan identifies each chosen runtime-specific binding.
  lines.push(`bindings (${data.stack.chosenBindings.length}):`);
  lines.push(...bindingLines(data.stack));
  lines.push(formatEnvironmentVariables(data.plan));
  if (data.plan.volumes.length > 0) {
    const names = [...new Set(data.plan.volumes.map((volume) => volume.name))].join(", ");
    lines.push(`volumes (${names.split(",").length}): ${names}`);
  }
  if (data.plan.ports.length > 0) {
    const ports = data.plan.ports
      .map(
        (port) =>
          `${port.service === undefined ? "" : `${port.service}:`}${port.host}:${port.container}/${port.protocol}`,
      )
      .join(", ");
    lines.push(`ports (${data.plan.ports.length}): ${ports}`);
  }
  if (data.plan.warnings.length > 0) {
    lines.push(`warnings (${data.plan.warnings.length}):`);
    for (const warning of data.plan.warnings) {
      lines.push(`  - ${warning}`);
    }
  }

  lines.push(`artifacts (${data.artifacts.length}):`);
  for (const artifact of data.artifacts) {
    lines.push(`  ${formatArtifactAction(artifact)}`);
  }

  const changed = data.artifacts.filter((artifact) => artifact.diff.length > 0);
  if (changed.length > 0) {
    lines.push("");
    lines.push(`diffs against ${data.outDir}:`);
    for (const artifact of changed) {
      lines.push(artifact.diff.replace(/\n$/, ""));
    }
  }
  return lines.join("\n");
}

/** Machine-readable plan manifest (`--json`), decoration-free. */
export function renderPlanJson(data: PlanSummaryData): string {
  const document = {
    stackName: data.stackName,
    outDir: data.outDir,
    services: data.plan.logicalServices.map((service) => ({
      name: service.name,
      provider: service.provider,
    })),
    bindings: data.stack.chosenBindings.map((binding) => ({
      integration: binding.integration,
      bindingId: binding.bindingId,
      targetCapability: binding.targetCapability,
    })),
    environmentVariables: data.plan.environmentReferences.map((reference) => ({
      name: reference.name,
      secret: reference.secret,
      ...(reference.value === undefined ? {} : { value: reference.value }),
      ...(reference.consumedBy === undefined ? {} : { consumedBy: reference.consumedBy }),
    })),
    volumes: [...new Set(data.plan.volumes.map((volume) => volume.name))],
    ports: data.plan.ports.map((port) => ({
      host: port.host,
      container: port.container,
      protocol: port.protocol,
      ...(port.service === undefined ? {} : { service: port.service }),
    })),
    warnings: data.plan.warnings,
    artifacts: data.artifacts.map((artifact) => ({
      path: artifact.path,
      action: artifact.action,
      owned: artifact.owned,
      diff: artifact.diff,
    })),
  };
  return JSON.stringify(document, null, 2);
}

/** Human summary of a completed generation run. */
export function renderGenerateHuman(
  outDir: string,
  written: Array<{ path: string; action: string }>,
): string {
  const lines: Array<string> = [`generated ${written.length} file(s) into ${outDir}:`];
  for (const artifact of written) {
    lines.push(`  ${artifact.action.padEnd(ACTION_COLUMN_WIDTH)}${artifact.path}`);
  }
  return lines.join("\n");
}

/** Machine-readable generation summary (`--json`). */
export function renderGenerateJson(
  outDir: string,
  written: Array<{ path: string; action: string }>,
): string {
  return JSON.stringify({ outDir, written }, null, 2);
}
