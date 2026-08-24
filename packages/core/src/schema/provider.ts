/**
 * Provider descriptors: shared metadata envelope for every provider category
 * (runtime, integration, service, renderer, publisher).
 *
 * Descriptors are plain data decoded with Effect Schema; they never contain
 * behavior (Architecture Principle 4).
 */
import { Schema } from "effect";
import { Capability, ProviderId } from "#schema/primitives.ts";

/** Provider categories remain distinct; no unified behavior-heavy component. */
export const ProviderKind = Schema.Literals([
  "runtime",
  "integration",
  "service",
  "renderer",
  "publisher",
]);

/** Curation lifecycle status of a provider. */
export const ProviderStatus = Schema.Literals(["experimental", "supported", "deprecated"]);

/**
 * JSON-Schema-like open description of the provider configuration object.
 * Kept as unconstrained JSON data in v0.1; a dedicated schema language is a
 * later decision (see PRD "Open Decisions": JSON Schema export).
 */
export const ConfigurationSchema = Schema.Record(Schema.String, Schema.Unknown);

/** Shared metadata envelope for all provider categories. */
export const ProviderDescriptor = Schema.Struct({
  id: ProviderId,
  kind: ProviderKind,
  displayName: Schema.NonEmptyString,
  description: Schema.String,
  status: ProviderStatus,
  configurationSchema: Schema.optional(ConfigurationSchema),
  providesCapabilities: Schema.Array(Capability),
  requiresCapabilities: Schema.Array(Capability),
  documentationReferences: Schema.Array(Schema.NonEmptyString),
});

export type ProviderKind = typeof ProviderKind.Type;
export type ProviderStatus = typeof ProviderStatus.Type;
export type ConfigurationSchema = typeof ConfigurationSchema.Type;
export type ProviderDescriptor = typeof ProviderDescriptor.Type;
