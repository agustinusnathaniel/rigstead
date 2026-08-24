/**
 * `DeploymentPlan`: an explicit renderer-ready plan.
 *
 * Contains logical services, configuration documents, environment references,
 * networks, volumes, ports, startup relationships, and artifact intents. The
 * plan is renderer input, not rendered output.
 *
 * Phase 4 addition: `PortMapping.service`, `VolumeSpec.service`,
 * `VolumeSpec.readOnly`, and `EnvironmentReference.consumedBy` associate flat
 * plan entries with their owning logical service. All four are optional so
 * existing plan producers stay valid; the Compose planner populates them so a
 * renderer never has to guess ownership.
 */
import { Schema } from "effect";
import {
  ArtifactPath,
  ContainerPath,
  EnvironmentVariableName,
  PortNumber,
  ProviderId,
} from "#schema/primitives.ts";

/** A service in logical (renderer-neutral) form. */
export const LogicalService = Schema.Struct({
  name: Schema.NonEmptyString,
  provider: ProviderId,
  image: Schema.optional(Schema.NonEmptyString),
  command: Schema.optional(Schema.Array(Schema.String)),
  restart: Schema.optional(Schema.Literals(["no", "always", "on-failure", "unless-stopped"])),
});

/** A configuration document the renderer must emit. */
export const ConfigurationDocument = Schema.Struct({
  path: ArtifactPath,
  format: Schema.Literals(["yaml", "json", "env", "text"]),
  content: Schema.String,
});

/** Reference to an environment variable consumed by the deployed stack. */
const EnvironmentReferenceBase = Schema.Struct({
  name: EnvironmentVariableName,
  secret: Schema.Boolean,
  /** Fixed non-secret value supplied by the deployment profile, when present. */
  value: Schema.optional(Schema.String),
  /** Logical service that consumes the variable, when attributable. */
  consumedBy: Schema.optional(Schema.NonEmptyString),
});

/** Secret references may never carry a literal value into a plan. */
export const EnvironmentReference = EnvironmentReferenceBase.pipe(
  Schema.refine(
    (value): value is typeof value => value.secret !== true || value.value === undefined,
  ),
);

/** A named network. */
export const NetworkSpec = Schema.Struct({
  name: Schema.NonEmptyString,
});

/**
 * A storage mount: `name` is the volume reference source — either a named
 * Docker-style volume or a relative bind-mount path (e.g. `./config/x`) —
 * and `mountPoint` is where it attaches inside the owning service.
 */
export const VolumeSpec = Schema.Struct({
  name: Schema.NonEmptyString,
  mountPoint: ContainerPath,
  /** Logical service the mount attaches to, when attributable. */
  service: Schema.optional(Schema.NonEmptyString),
  /** Whether the mount is read-only inside the container. */
  readOnly: Schema.optional(Schema.Boolean),
});

/** A port exposure. */
export const PortMapping = Schema.Struct({
  host: PortNumber,
  container: PortNumber,
  protocol: Schema.Literals(["tcp", "udp"]),
  /** Logical service that publishes the port, when attributable. */
  service: Schema.optional(Schema.NonEmptyString),
});

/** Startup ordering between two logical services. */
export const StartupRelationship = Schema.Struct({
  service: Schema.NonEmptyString,
  dependsOn: Schema.NonEmptyString,
});

/** Intent to produce an artifact; `generator` names the responsible stage. */
export const ArtifactIntent = Schema.Struct({
  path: ArtifactPath,
  generator: Schema.NonEmptyString,
});

/** The complete generation plan consumed by renderer and application stages. */
export const DeploymentPlan = Schema.Struct({
  stackName: Schema.NonEmptyString,
  logicalServices: Schema.Array(LogicalService),
  configurationDocuments: Schema.Array(ConfigurationDocument),
  environmentReferences: Schema.Array(EnvironmentReference),
  networks: Schema.Array(NetworkSpec),
  volumes: Schema.Array(VolumeSpec),
  ports: Schema.Array(PortMapping),
  startupRelationships: Schema.Array(StartupRelationship),
  artifactIntents: Schema.Array(ArtifactIntent),
  /** Deterministic operator-facing caveats collected during planning. */
  warnings: Schema.Array(Schema.String),
});

export type LogicalService = typeof LogicalService.Type;
export type ConfigurationDocument = typeof ConfigurationDocument.Type;
export type EnvironmentReference = typeof EnvironmentReference.Type;
export type NetworkSpec = typeof NetworkSpec.Type;
export type VolumeSpec = typeof VolumeSpec.Type;
export type PortMapping = typeof PortMapping.Type;
export type StartupRelationship = typeof StartupRelationship.Type;
export type ArtifactIntent = typeof ArtifactIntent.Type;
export type DeploymentPlan = typeof DeploymentPlan.Type;
