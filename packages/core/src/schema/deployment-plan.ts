/**
 * `DeploymentPlan`: an explicit renderer-ready plan.
 *
 * Contains logical services, configuration documents, environment references,
 * networks, volumes, ports, startup relationships, and artifact intents. The
 * plan is renderer input, not rendered output.
 */
import { Schema } from "effect";
import {
  ArtifactPath,
  ContainerPath,
  EnvironmentVariableName,
  PortNumber,
  ProviderId,
} from "./primitives.ts";

/** A service in logical (renderer-neutral) form. */
export const LogicalService = Schema.Struct({
  name: Schema.NonEmptyString,
  provider: ProviderId,
  image: Schema.optional(Schema.NonEmptyString),
});

/** A configuration document the renderer must emit. */
export const ConfigurationDocument = Schema.Struct({
  path: ArtifactPath,
  format: Schema.Literals(["yaml", "json", "env", "text"]),
  content: Schema.String,
});

/** Reference to an environment variable consumed by the deployed stack. */
export const EnvironmentReference = Schema.Struct({
  name: EnvironmentVariableName,
  secret: Schema.Boolean,
});

/** A named network. */
export const NetworkSpec = Schema.Struct({
  name: Schema.NonEmptyString,
});

/** A named volume with its mount point inside a service. */
export const VolumeSpec = Schema.Struct({
  name: Schema.NonEmptyString,
  mountPoint: ContainerPath,
});

/** A port exposure. */
export const PortMapping = Schema.Struct({
  port: PortNumber,
  protocol: Schema.Literals(["tcp", "udp"]),
});

/** Startup ordering between two logical services. */
export const StartupRelationship = Schema.Struct({
  service: Schema.NonEmptyString,
  dependsOn: Schema.NonEmptyString,
});

/** Intent to produce an artifact; realized by the renderer. */
export const ArtifactIntent = Schema.Struct({
  path: ArtifactPath,
  generator: Schema.NonEmptyString,
});

/** The complete renderer-ready plan. */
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
