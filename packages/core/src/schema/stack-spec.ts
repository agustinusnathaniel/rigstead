/**
 * `StackSpec`: versioned portable user intent.
 *
 * Contains selected runtime, integrations, model configuration, and renderer
 * choice. It must not contain resolved container topology — that is the job of
 * `ResolvedStack` and `DeploymentPlan`.
 *
 * Field names follow the illustrative specification in the PRD; unknown or
 * misspelled fields are rejected on decode (Effect Schema Policy rule 4).
 */
import { Schema } from "effect";
import { EnvironmentVariableName, ProviderId, StackName } from "#schema/primitives.ts";
import { ApiVersion, SpecKind } from "#schema/version.ts";

/** Selected runtime provider. */
export const RuntimeSelection = Schema.Struct({
  provider: ProviderId,
});

/** Selected memory provider. */
export const MemorySelection = Schema.Struct({
  provider: ProviderId,
});

/** A selected interface provider (gateway into the stack). */
export const InterfaceSelection = Schema.Struct({
  provider: ProviderId,
});

/** Credential reference for model access: an environment variable name. */
export const ModelCredential = Schema.Struct({
  environment: EnvironmentVariableName,
});

/** Model routing configuration. */
export const ModelSelection = Schema.Struct({
  provider: ProviderId,
  model: Schema.NonEmptyString,
  credential: ModelCredential,
});

/** Deployment renderer choice. Compose is the only v0.1 renderer (AD-012). */
export const DeploymentSelection = Schema.Struct({
  renderer: Schema.Literal("compose"),
});

/** The `spec` body of a stack specification. */
export const SpecBody = Schema.Struct({
  runtime: RuntimeSelection,
  memory: Schema.optional(MemorySelection),
  interfaces: Schema.Array(InterfaceSelection),
  model: Schema.optional(ModelSelection),
  deployment: DeploymentSelection,
});

/** Document metadata. */
export const Metadata = Schema.Struct({
  name: StackName,
});

/** The complete versioned portable user intent. */
export const StackSpec = Schema.Struct({
  apiVersion: ApiVersion,
  kind: SpecKind,
  metadata: Metadata,
  spec: SpecBody,
});

export type RuntimeSelection = typeof RuntimeSelection.Type;
export type MemorySelection = typeof MemorySelection.Type;
export type InterfaceSelection = typeof InterfaceSelection.Type;
export type ModelCredential = typeof ModelCredential.Type;
export type ModelSelection = typeof ModelSelection.Type;
export type DeploymentSelection = typeof DeploymentSelection.Type;
export type SpecBody = typeof SpecBody.Type;
export type Metadata = typeof Metadata.Type;
export type StackSpec = typeof StackSpec.Type;
