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
  type ProviderDeploymentProfile,
  type ServicePortProfile,
  profileEntryFor,
} from "#model/profile.ts";
import { managedFileHeader } from "#model/managed-file.ts";
import { serializeConfigurationDocument } from "#model/compose-model.ts";

/** Stable diagnostic codes for planning failures. */
export type PlanErrorCode =
  | "KL-PLN-001"
  | "KL-PLN-002"
  | "KL-PLN-003"
  | "KL-PLN-004"
  | "KL-PLN-005"
  | "KL-PLN-006"
  | "KL-PLN-007"
  | "KL-PLN-008"
  | "KL-PLN-009";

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

/** Validate a host-side Compose source before it reaches generated YAML. */
const planMountSource = (value: string, context: string): Result.Result<string, PlanError> => {
  const relative = value.startsWith("./") ? value.slice(2) : value;
  const unsafe =
    value.length === 0 ||
    value.startsWith("/") ||
    /^[A-Za-z]:[\\/]/.test(value) ||
    value.includes("\\") ||
    relative.length === 0 ||
    relative
      .split("/")
      .some((segment) => segment.length === 0 || segment === "." || segment === "..");
  if (unsafe) {
    return fail(
      "KL-PLN-009",
      value,
      `Mount source "${value}" (${context}) is not a safe project-relative path or named volume.`,
    );
  }
  return Result.succeed(value);
};

/* --------------------------- derivation ---------------------------- */

/** The provider a chosen binding integrates into the stack. */
const bindingProvider = (binding: ChosenBinding): ProviderId => binding.integration;

/** First contributed service of a binding, if it deploys one. */
const primaryServiceOf = (binding: ChosenBinding): string | undefined =>
  binding.contributes?.services?.[0];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Deterministic recursive merge for co-located native provider configuration. */
const mergeConfiguration = (
  base: Record<string, unknown>,
  contribution: Record<string, unknown>,
): Record<string, unknown> => {
  const merged: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(contribution)) {
    const existing = merged[key];
    merged[key] =
      isRecord(existing) && isRecord(value) ? mergeConfiguration(existing, value) : value;
  }
  return merged;
};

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
  /** Providers in deterministic deployment-overlay order. */
  const deploymentProviders: Array<ProviderId> = [];

  const associateProvider = (provider: ProviderId, service: string): void => {
    if (providerServices.has(provider)) return;
    providerServices.set(provider, service);
    deploymentProviders.push(provider);
  };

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
    associateProvider(provider, entry.service);
    return Result.succeed(undefined);
  };

  const runtimeAdded = addService(runtimeProvider);
  if (Result.isFailure(runtimeAdded)) return Result.fail(runtimeAdded.failure);

  const runtimeServiceName = services[0]?.name;
  const ownerOf = (binding: ChosenBinding): string | undefined =>
    primaryServiceOf(binding) ?? providerServices.get(binding.integration) ?? runtimeServiceName;

  for (const binding of stack.chosenBindings) {
    for (const serviceName of binding.contributes?.services ?? []) {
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
      if (entry.service !== serviceName) {
        return fail(
          "KL-PLN-002",
          provider,
          `Binding "${binding.bindingId}" contributes service "${serviceName}", but its ` +
            `deployment profile declares "${entry.service}".`,
        );
      }
      associateProvider(provider, serviceName);
      if (serviceNames.has(serviceName)) continue;
      serviceNames.add(serviceName);
      services.push({ name: serviceName, provider });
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
  const profilesForService = (serviceName: string): Array<ProviderDeploymentProfile> =>
    deploymentProviders.flatMap((provider) => {
      if (providerServices.get(provider) !== serviceName) return [];
      const entry = profileEntryFor(profile, provider);
      return entry === undefined ? [] : [entry];
    });

  const logicalServices: Array<LogicalService> = [];
  for (const service of services) {
    const baseProfile = profileEntryFor(profile, service.provider);
    let image = baseProfile?.image;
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
    const overrides = profilesForService(service.name)
      .map((entry) => entry.commandOverride)
      .filter((command): command is ReadonlyArray<string> => command !== undefined);
    if (overrides.length > 1) {
      return fail(
        "KL-PLN-007",
        service.name,
        `Service "${service.name}" received more than one native command override; ` +
          "the selected integrations cannot safely share one process.",
      );
    }
    const command = overrides[0] ?? baseProfile?.command;
    logicalServices.push({
      name: service.name,
      provider: service.provider,
      image,
      ...(command === undefined ? {} : { command: [...command] }),
      ...(baseProfile?.restart === undefined ? {} : { restart: baseProfile.restart }),
    });
  }

  // Ports: published host/container pairs from every profile attached to the
  // service. Native integrations (for example Hermes' dashboard) can expose
  // a port without inventing a second container.
  const ports: Array<PortMapping> = [];
  const seenPorts = new Set<string>();
  const seenPublishedPorts = new Map<string, string>();
  for (const service of logicalServices) {
    for (const entry of profilesForService(service.name)) {
      for (const port of (entry.ports ?? []).filter(
        (candidate): candidate is ServicePortProfile & { readonly host: number } =>
          candidate.host !== undefined,
      )) {
        const protocol = port.protocol ?? ("tcp" as const);
        const identity = `${service.name}\u0000${port.host}\u0000${port.container}\u0000${protocol}`;
        if (seenPorts.has(identity)) continue;
        const publishedIdentity = `${port.host}\u0000${protocol}`;
        const existingService = seenPublishedPorts.get(publishedIdentity);
        if (existingService !== undefined) {
          return fail(
            "KL-PLN-008",
            service.name,
            `Host port ${port.host}/${protocol} is already published by service ` +
              `"${existingService}"; Docker cannot bind it twice.`,
          );
        }
        seenPorts.add(identity);
        seenPublishedPorts.set(publishedIdentity, service.name);
        ports.push({
          service: service.name,
          host: port.host,
          container: port.container,
          protocol,
        });
      }
    }
  }

  // Mounts and bind-mount configuration documents, in binding claim order.
  const volumes: Array<VolumeSpec> = [];
  const seenMounts = new Set<string>();
  const configurationDocuments: Array<ConfigurationDocument> = [];
  const seenConfigPaths = new Set<string>();

  const addMount = (
    owner: string,
    source: string,
    target: string,
    readOnly: boolean | undefined,
    context: string,
  ): Result.Result<void, PlanError> => {
    const identity = `${owner}\u0000${source}\u0000${target}`;
    if (seenMounts.has(identity)) return Result.succeed(undefined);
    const mountSource = planMountSource(source, context);
    if (Result.isFailure(mountSource)) return Result.fail(mountSource.failure);
    const mountPoint = planContainerPath(target, context);
    if (Result.isFailure(mountPoint)) return Result.fail(mountPoint.failure);
    seenMounts.add(identity);
    volumes.push({
      name: mountSource.success,
      mountPoint: mountPoint.success,
      service: owner,
      ...(readOnly === undefined ? {} : { readOnly }),
    });
    return Result.succeed(undefined);
  };

  const configurationForService = (serviceName: string): Record<string, unknown> => {
    let content: Record<string, unknown> = {};
    for (const entry of profilesForService(serviceName)) {
      const defaults = entry.configuration?.defaults;
      if (defaults !== undefined) {
        content = mergeConfiguration(content, { ...defaults });
      }
    }
    for (const provider of deploymentProviders) {
      if (providerServices.get(provider) !== serviceName) continue;
      const record = stack.normalizedConfiguration[provider];
      if (!isRecord(record)) continue;
      content = mergeConfiguration(
        content,
        Object.fromEntries(Object.entries(record).filter(([key]) => key !== "image")),
      );
    }
    // A binding may contribute configuration without materializing its own
    // service. Attach that config to the runtime service rather than silently
    // dropping it from the generated document.
    for (const binding of stack.chosenBindings) {
      if (providerServices.has(binding.integration)) continue;
      if (ownerOf(binding) !== serviceName) continue;
      const record = stack.normalizedConfiguration[binding.integration];
      if (!isRecord(record)) continue;
      content = mergeConfiguration(content, record);
    }
    if (serviceName === logicalServices[0]?.name && stack.model !== undefined) {
      content = mergeConfiguration(content, {
        model: {
          provider: stack.model.provider,
          default: stack.model.model,
        },
      });
    }
    return content;
  };

  // Deployment-profile mounts/configuration apply even when a provider is a
  // native feature of an existing service rather than a separate container.
  for (const service of logicalServices) {
    for (const entry of profilesForService(service.name)) {
      for (const mount of entry.mounts ?? []) {
        const mounted = addMount(
          service.name,
          mount.source,
          mount.target,
          mount.readOnly,
          `deployment profile for provider "${entry.provider}"`,
        );
        if (Result.isFailure(mounted)) return Result.fail(mounted.failure);
      }
      const configuration = entry.configuration;
      if (configuration === undefined) continue;
      if (configuration.format !== "yaml") {
        return fail(
          "KL-PLN-005",
          entry.provider,
          `Deployment profile configuration for "${entry.provider}" uses unsupported ` +
            `format "${configuration.format}".`,
        );
      }
      const documentPath = planArtifactPath(toArtifactPath(configuration.path));
      if (Result.isFailure(documentPath)) return Result.fail(documentPath.failure);
      const source = configuration.path.startsWith("./")
        ? configuration.path
        : `./${configuration.path}`;
      const mounted = addMount(
        service.name,
        source,
        configuration.target,
        configuration.readOnly,
        `configuration for provider "${entry.provider}"`,
      );
      if (Result.isFailure(mounted)) return Result.fail(mounted.failure);
      if (seenConfigPaths.has(documentPath.success)) continue;
      const content = configurationForService(service.name);
      if (Object.keys(content).length === 0) {
        return fail(
          "KL-PLN-005",
          entry.provider,
          `Deployment profile for "${entry.provider}" requires configuration at ` +
            `"${documentPath.success}", but the resolved service contributes no content.`,
        );
      }
      seenConfigPaths.add(documentPath.success);
      configurationDocuments.push({
        path: documentPath.success,
        format: "yaml",
        content: `${managedFileHeader("#")}\n\n${serializeConfigurationDocument(content)}`,
      });
    }
  }

  for (const binding of stack.chosenBindings) {
    const mounts = binding.contributes?.mounts ?? [];
    if (mounts.length === 0) continue;
    const owner = ownerOf(binding);
    if (owner === undefined) {
      return fail(
        "KL-PLN-004",
        binding.bindingId,
        `Binding "${binding.bindingId}" contributes mounts but no service to attach them to.`,
      );
    }
    for (const mount of mounts) {
      const mounted = addMount(
        owner,
        mount.source,
        mount.target,
        mount.readOnly,
        `binding "${binding.bindingId}"`,
      );
      if (Result.isFailure(mounted)) return Result.fail(mounted.failure);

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
    const owner = ownerOf(binding);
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
      const owner = ownerOf(binding);
      environmentReferences.push({
        name: requirement.name,
        secret: false,
        ...(owner === undefined ? {} : { consumedBy: owner }),
      });
    }
  }

  for (const service of logicalServices) {
    for (const entry of profilesForService(service.name)) {
      for (const fixed of entry.environment ?? []) {
        if (seenEnv.has(fixed.name)) continue;
        seenEnv.add(fixed.name);
        environmentReferences.push({
          name: fixed.name as EnvironmentReference["name"],
          secret: false,
          value: fixed.value,
          consumedBy: service.name,
        });
      }
    }
  }

  // Startup relationships from explicit dependency contributions only.
  const startupRelationships: Array<StartupRelationship> = [];
  const seenRelationships = new Set<string>();
  for (const binding of stack.chosenBindings) {
    const dependencies = binding.contributes?.dependencies ?? [];
    if (dependencies.length === 0) continue;
    const declarer = ownerOf(binding);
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
      if (declarer === target) continue;
      const identity = `${declarer}\u0000${target}`;
      if (seenRelationships.has(identity)) continue;
      seenRelationships.add(identity);
      startupRelationships.push({ service: declarer, dependsOn: target });
    }
  }

  // Artifact intents cover the complete generated project in emission order.
  // The application shell supplies the validated source document; the
  // Compose renderer realizes the remaining deployment artifacts.
  const artifactIntents: Array<ArtifactIntent> = [];
  const sourcePath = planArtifactPath("klyro.yaml");
  if (Result.isFailure(sourcePath)) return Result.fail(sourcePath.failure);
  artifactIntents.push({ path: sourcePath.success, generator: "application-shell" });
  for (const staticPath of ["compose.yaml", ".env.example", ".gitignore", "README.md"]) {
    const validated = planArtifactPath(staticPath);
    if (Result.isFailure(validated)) return Result.fail(validated.failure);
    artifactIntents.push({ path: validated.success, generator: "renderer-compose" });
  }
  for (const document of configurationDocuments) {
    artifactIntents.push({ path: document.path, generator: "renderer-compose" });
  }

  const warnings: Array<string> = [];
  const seenWarnings = new Set<string>();
  const addWarning = (warning: string): void => {
    if (seenWarnings.has(warning)) return;
    seenWarnings.add(warning);
    warnings.push(warning);
  };
  for (const service of logicalServices) {
    for (const entry of profilesForService(service.name)) {
      for (const note of entry.operationalNotes ?? []) addWarning(note);
    }
  }
  for (const warning of stack.warnings) addWarning(warning);

  const decodedPlan = decodeUnknownResult(DeploymentPlan)({
    stackName: stack.stackName,
    logicalServices,
    configurationDocuments,
    environmentReferences,
    networks: [{ name: `${stack.stackName}-net` }],
    volumes,
    ports,
    startupRelationships,
    artifactIntents,
    warnings,
  });
  if (Result.isFailure(decodedPlan)) {
    return fail(
      "KL-PLN-006",
      stack.stackName,
      `Deployment facts for stack "${stack.stackName}" produced an invalid plan ` +
        `(${formatIssueMessage(decodedPlan.failure)}).`,
    );
  }
  return Result.succeed(decodedPlan.success);
}
