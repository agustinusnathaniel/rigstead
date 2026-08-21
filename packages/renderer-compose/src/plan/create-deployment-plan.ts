/**
 * Planner: `ResolvedStack` + deployment profile -> `DeploymentPlan`
 * (PRD "Core Data Model": DeploymentPlan semantics).
 *
 * Pure domain logic (Architecture Principle 4): no Node built-ins, no I/O, no
 * Effect runtime. Fail-loud (Architecture Principle 15 / AD-022): unresolved
 * conflicts, providers that deploy without a curated profile entry, services
 * without a resolvable image, dangling dependency references, and catalog
 * mount data that violates container/artifact path shapes are hard typed
 * errors (`KL-PLN-###`), never silent skips.
 *
 * Deterministic derivation rules (fixed order, no Map iteration leakage):
 *
 * 1. Services: the runtime service first (the anchor every binding attaches
 *    to), then each chosen binding's contributed services in binding claim
 *    order, then any not-yet-deployed transitive dependencies in discovery
 *    order. Duplicates collapse to the first occurrence.
 * 2. Environment references: `ResolvedStack.requiredSecrets` first (their
 *    authoritative order), attributed to the contributing binding's primary
 *    service or, unclaimed, to the runtime service; then non-secret binding
 *    requirements in claim order.
 * 3. Volumes/mounts: chosen-binding mounts in claim order, owned by the
 *    binding's primary service. Sources keep their declared form — named
 *    volume or relative bind path — the renderer decides compose syntax by
 *    shape.
 * 4. Startup relationships: only from explicit binding `dependencies`
 *    contributions. Direction is data-driven (declaring integration depends
 *    on the referenced provider's service); capability semantics are never
 *    inferred here, keeping this free of runtime-selection logic.
 * 5. Configuration documents: one per `./config/...` bind mount, holding the
 *    owning provider's normalized configuration minus deployment-only keys,
 *    serialized with sorted keys.
 */
import { Result } from "effect";
import {
  DeploymentPlan,
  type ArtifactIntent,
  type ConfigurationDocument,
  type EnvironmentReference,
  type LogicalService,
  type PortMapping,
  type StartupRelationship,
  type VolumeSpec,
} from "@klyro/core/schema/deployment-plan";
import type { ResolvedStack, ChosenBinding } from "@klyro/core/schema/resolved-stack";
import { ArtifactPath, ContainerPath, type ProviderId } from "@klyro/core/schema/primitives";
import { decodeUnknownResult, formatIssueMessage } from "@klyro/core/schema/parse";
import {
  type ComposeDeploymentProfile,
  type ServicePortProfile,
  profileEntryFor,
} from "../model/profile.ts";
import { managedFileHeader } from "../model/managed-file.ts";
import { serializeConfigurationDocument } from "../model/compose-model.ts";

/** Stable diagnostic codes for planning failures. */
export type PlanErrorCode =
  | "KL-PLN-001"
  | "KL-PLN-002"
  | "KL-PLN-003"
  | "KL-PLN-004"
  | "KL-PLN-005"
  | "KL-PLN-006";

/** A single typed planning failure (PRD representative error: PlanError). */
export interface PlanError {
  readonly _tag: "PlanError";
  readonly code: PlanErrorCode;
  /** Provider id, service name, or reference the failure is about. */
  readonly subject: string;
  readonly message: string;
}

const fail = (
  code: PlanErrorCode,
  subject: string,
  message: string,
): Result.Result<never, PlanError> => Result.fail({ _tag: "PlanError", code, subject, message });

/* ------------------------- brand boundaries ------------------------ */

const decodeArtifactPathValue = decodeUnknownResult(ArtifactPath);
const decodeContainerPathValue = decodeUnknownResult(ContainerPath);

/**
 * Validate a project-relative artifact path derived from catalog or profile
 * data (`KL-PLN-006` on violation). Static literals go through the same gate
 * so a typo fails at plan time instead of corrupting an artifact set.
 */
const planArtifactPath = (value: string): Result.Result<ArtifactPath, PlanError> => {
  const decoded = decodeArtifactPathValue(value);
  return decoded._tag === "Success"
    ? Result.succeed(decoded.success)
    : fail(
        "KL-PLN-006",
        value,
        `"${value}" is not a safe project-relative artifact path (${formatIssueMessage(decoded.failure)}).`,
      );
};

/** Validate an absolute container path contributed by catalog mount data. */
const planContainerPath = (
  value: string,
  context: string,
): Result.Result<ContainerPath, PlanError> => {
  const decoded = decodeContainerPathValue(value);
  return decoded._tag === "Success"
    ? Result.succeed(decoded.success)
    : fail(
        "KL-PLN-006",
        value,
        `Mount target "${value}" (${context}) is not a valid absolute container path.`,
      );
};

/* --------------------------- derivation ---------------------------- */

/** The provider a chosen binding integrates into the stack. */
const bindingProvider = (binding: ChosenBinding): ProviderId => binding.integration;

/** First contributed service of a binding, if it deploys one. */
const primaryServiceOf = (binding: ChosenBinding): string | undefined =>
  binding.contributes?.services?.[0];

/**
 * Normalize a bind-mount source into a project-relative artifact path:
 * compose volume syntax keeps the leading `./` (required so Compose reads it
 * as a bind, not a named volume), while artifact PATHS must satisfy the
 * canonical `ArtifactPath` shape (no dot segments) so the safe writer accepts
 * them.
 */
const toArtifactPath = (source: string): string => source.replace(/^\.\//, "");

interface ServiceEntry {
  /** Compose service name. */
  readonly name: string;
  /** Owning provider id (attribution for images and env requirements). */
  readonly provider: ProviderId;
}

/**
 * Create the renderer-ready deployment plan for a fully resolved stack.
 *
 * Returns `Result.fail` with a stable `KL-PLN-###` diagnostic for every
 * condition that would otherwise produce an inoperable project.
 */
export function createDeploymentPlan(
  stack: ResolvedStack,
  profile: ComposeDeploymentProfile,
): Result.Result<DeploymentPlan, PlanError> {
  // Defensive guard: the application shell already fails validation on
  // conflicts before planning; enforcing it here keeps the planner total and
  // safe to call directly (AD-022: failures precede artifacts).
  if (stack.unresolvedConflicts.length > 0) {
    return fail(
      "KL-PLN-001",
      stack.stackName,
      `Stack "${stack.stackName}" carries ${stack.unresolvedConflicts.length} unresolved ` +
        "conflict(s); resolve them before planning.",
    );
  }
  if (stack.selectedProviders.length === 0) {
    return fail(
      "KL-PLN-002",
      stack.stackName,
      `Stack "${stack.stackName}" selected no providers; nothing to plan.`,
    );
  }

  // The runtime anchors the service list: first capability supplier claimed
  // by a chosen binding, else the first explicitly selected provider.
  const runtimeProvider = stack.chosenBindings[0]?.runtime ?? stack.selectedProviders[0];

  const services: Array<ServiceEntry> = [];
  const serviceNames = new Set<string>();
  /** provider id -> its service name (first service wins attribution). */
  const providerServices = new Map<string, string>();

  const addService = (provider: ProviderId): Result.Result<void, PlanError> => {
    if (providerServices.has(provider)) return Result.succeed(undefined);
    const entry = profileEntryFor(profile, provider);
    if (entry === undefined) {
      return fail(
        "KL-PLN-002",
        provider,
        `Provider "${provider}" deploys as a service but has no Compose deployment ` +
          "profile entry (image/service facts).",
      );
    }
    if (!serviceNames.has(entry.service)) {
      serviceNames.add(entry.service);
      services.push({ name: entry.service, provider });
    }
    if (!providerServices.has(provider)) {
      providerServices.set(provider, entry.service);
    }
    return Result.succeed(undefined);
  };

  const runtimeAdded = addService(runtimeProvider);
  if (Result.isFailure(runtimeAdded)) return Result.fail(runtimeAdded.failure);

  for (const binding of stack.chosenBindings) {
    for (const serviceName of binding.contributes?.services ?? []) {
      if (serviceNames.has(serviceName)) continue;
      const provider = bindingProvider(binding);
      const entry = profileEntryFor(profile, provider);
      if (entry === undefined) {
        return fail(
          "KL-PLN-002",
          provider,
          `Binding "${binding.bindingId}" contributes service "${serviceName}" for provider ` +
            `"${provider}", which has no Compose deployment profile entry.`,
        );
      }
      serviceNames.add(serviceName);
      services.push({ name: serviceName, provider });
      if (!providerServices.has(provider)) {
        providerServices.set(provider, serviceName);
      }
    }
  }

  // Transitive dependencies that nothing selected deploys still need to run.
  for (const dependency of stack.transitiveDependencies) {
    if (providerServices.has(dependency)) continue;
    const added = addService(dependency);
    if (Result.isFailure(added)) return Result.fail(added.failure);
  }

  // Images: curated profile entry first, binding-contributed configuration as
  // documented fallback, then fail loudly (an imageless service is invalid).
  const logicalServices: Array<LogicalService> = [];
  for (const service of services) {
    let image = profileEntryFor(profile, service.provider)?.image;
    if (image === undefined) {
      const configured = stack.normalizedConfiguration[service.provider]?.image;
      image = typeof configured === "string" ? configured : undefined;
    }
    if (image === undefined || image.length === 0) {
      return fail(
        "KL-PLN-003",
        service.name,
        `Service "${service.name}" (provider "${service.provider}") has no container image: ` +
          "no profile entry image and no image in normalized configuration.",
      );
    }
    logicalServices.push({ name: service.name, provider: service.provider, image });
  }

  // Ports: published host ports from the profile, in service order.
  const ports: Array<PortMapping> = logicalServices.flatMap((service) => {
    const entry = profileEntryFor(profile, service.provider);
    return (entry?.ports ?? [])
      .filter(
        (port): port is ServicePortProfile & { readonly host: number } => port.host !== undefined,
      )
      .map((port) => ({
        service: service.name,
        port: port.host,
        protocol: port.protocol ?? ("tcp" as const),
      }));
  });

  // Mounts and bind-mount configuration documents, in binding claim order.
  const volumes: Array<VolumeSpec> = [];
  const seenMounts = new Set<string>();
  const configurationDocuments: Array<ConfigurationDocument> = [];
  const seenConfigPaths = new Set<string>();
  for (const binding of stack.chosenBindings) {
    const mounts = binding.contributes?.mounts ?? [];
    if (mounts.length === 0) continue;
    const owner = primaryServiceOf(binding);
    if (owner === undefined) {
      return fail(
        "KL-PLN-004",
        binding.bindingId,
        `Binding "${binding.bindingId}" contributes mounts but no service to attach them to.`,
      );
    }
    for (const mount of mounts) {
      const identity = `${owner}\u0000${mount.source}\u0000${mount.target}`;
      if (seenMounts.has(identity)) continue;
      seenMounts.add(identity);
      const mountPoint = planContainerPath(mount.target, `binding "${binding.bindingId}"`);
      if (Result.isFailure(mountPoint)) return Result.fail(mountPoint.failure);
      volumes.push({
        name: mount.source,
        mountPoint: mountPoint.success,
        service: owner,
        ...(mount.readOnly === undefined ? {} : { readOnly: mount.readOnly }),
      });

      // A ./config bind mount carries the integration's runtime-facing
      // configuration into the generated project (Generated Project tree).
      if (mount.source.startsWith("./config/") && !seenConfigPaths.has(mount.source)) {
        seenConfigPaths.add(mount.source);
        const record = stack.normalizedConfiguration[bindingProvider(binding)];
        const content =
          typeof record === "object" && record !== null
            ? Object.fromEntries(Object.entries(record).filter(([key]) => key !== "image"))
            : undefined;
        if (content === undefined || Object.keys(content).length === 0) {
          return fail(
            "KL-PLN-005",
            bindingProvider(binding),
            `Bind mount "${mount.source}" declares a configuration directory, but provider ` +
              `"${String(bindingProvider(binding))}" contributes no configuration content for it.`,
          );
        }
        const documentPath = planArtifactPath(`${toArtifactPath(mount.source)}/config.yaml`);
        if (Result.isFailure(documentPath)) return Result.fail(documentPath.failure);
        configurationDocuments.push({
          path: documentPath.success,
          format: "yaml",
          content: `${managedFileHeader("#")}\n\n${serializeConfigurationDocument(content)}`,
        });
      }
    }
  }

  // Environment wiring: required secrets in their authoritative order first
  // (attributed to the claiming binding's service, else the runtime), then
  // non-secret binding requirements in claim order.
  const secretOwners = new Map<string, string>();
  for (const binding of stack.chosenBindings) {
    const owner = primaryServiceOf(binding);
    if (owner === undefined) continue;
    for (const requirement of binding.contributes?.environmentRequirements ?? []) {
      if (requirement.secret === true && !secretOwners.has(requirement.name)) {
        secretOwners.set(requirement.name, owner);
      }
    }
  }
  const environmentReferences: Array<EnvironmentReference> = [];
  const seenEnv = new Set<string>();
  for (const secret of stack.requiredSecrets) {
    if (seenEnv.has(secret.environment)) continue;
    seenEnv.add(secret.environment);
    environmentReferences.push({
      name: secret.environment,
      secret: true,
      consumedBy: secretOwners.get(secret.environment) ?? logicalServices[0].name,
    });
  }
  for (const binding of stack.chosenBindings) {
    for (const requirement of binding.contributes?.environmentRequirements ?? []) {
      if (requirement.secret === true || seenEnv.has(requirement.name)) continue;
      seenEnv.add(requirement.name);
      const owner = primaryServiceOf(binding);
      environmentReferences.push({
        name: requirement.name,
        secret: false,
        ...(owner === undefined ? {} : { consumedBy: owner }),
      });
    }
  }

  // Startup relationships from explicit dependency contributions only.
  const startupRelationships: Array<StartupRelationship> = [];
  const seenRelationships = new Set<string>();
  for (const binding of stack.chosenBindings) {
    const dependencies = binding.contributes?.dependencies ?? [];
    if (dependencies.length === 0) continue;
    const declarer = primaryServiceOf(binding);
    if (declarer === undefined) {
      return fail(
        "KL-PLN-004",
        binding.bindingId,
        `Binding "${binding.bindingId}" declares dependencies but contributes no service that ` +
          "could depend on them.",
      );
    }
    for (const dependency of dependencies) {
      const target = providerServices.get(dependency);
      if (target === undefined) {
        return fail(
          "KL-PLN-004",
          dependency,
          `Binding "${binding.bindingId}" depends on provider "${dependency}", which materializes ` +
            "no service in this plan.",
        );
      }
      const identity = `${declarer}\u0000${target}`;
      if (seenRelationships.has(identity)) continue;
      seenRelationships.add(identity);
      startupRelationships.push({ service: declarer, dependsOn: target });
    }
  }

  // Artifact intents mirror exactly what the renderer emits, in emission order.
  const artifactIntents: Array<ArtifactIntent> = [];
  for (const staticPath of ["compose.yaml", ".env.example", ".gitignore", "README.md"]) {
    const validated = planArtifactPath(staticPath);
    if (Result.isFailure(validated)) return Result.fail(validated.failure);
    artifactIntents.push({ path: validated.success, generator: "renderer-compose" });
  }
  for (const document of configurationDocuments) {
    artifactIntents.push({ path: document.path, generator: "renderer-compose" });
  }

  return Result.succeed({
    stackName: stack.stackName,
    logicalServices,
    configurationDocuments,
    environmentReferences,
    networks: [{ name: `${stack.stackName}-net` }],
    volumes,
    ports,
    startupRelationships,
    artifactIntents,
  });
}
