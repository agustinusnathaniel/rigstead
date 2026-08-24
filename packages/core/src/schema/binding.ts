/**
 * Bindings: the explicit mechanism connecting an integration to a compatible
 * runtime capability (Architecture Principle 9).
 *
 * A binding may contribute configuration, dependencies, services, environment
 * requirements, mounts, warnings, and validation rules.
 */
import { Schema } from "effect";
import { Capability, EnvironmentVariableName, ProviderId } from "#schema/primitives.ts";

/** Binding mechanism kinds drawn from the PRD's illustrative bindings. */
export const BindingKind = Schema.Literals(["native", "mcp", "runtime-extension"]);

/** A filesystem mount contributed by a binding. */
export const Mount = Schema.Struct({
  source: Schema.NonEmptyString,
  target: Schema.NonEmptyString,
  readOnly: Schema.optional(Schema.Boolean),
});

/** An environment requirement contributed by a binding. */
export const EnvironmentRequirement = Schema.Struct({
  name: EnvironmentVariableName,
  secret: Schema.optional(Schema.Boolean),
});

/**
 * A declarative validation rule contributed by a binding. Rules are data;
 * their evaluation belongs to the resolver (later phase).
 */
export const ValidationRule = Schema.Struct({
  id: Schema.NonEmptyString,
  description: Schema.String,
});

/** Everything a binding can contribute to a resolved stack. */
export const BindingContribution = Schema.Struct({
  configuration: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  dependencies: Schema.optional(Schema.Array(ProviderId)),
  services: Schema.optional(Schema.Array(Schema.NonEmptyString)),
  environmentRequirements: Schema.optional(Schema.Array(EnvironmentRequirement)),
  mounts: Schema.optional(Schema.Array(Mount)),
  warnings: Schema.optional(Schema.Array(Schema.String)),
  validationRules: Schema.optional(Schema.Array(ValidationRule)),
});

/** An explicit integration-to-runtime-capability connection. */
export const Binding = Schema.Struct({
  id: Schema.NonEmptyString,
  provider: ProviderId,
  kind: BindingKind,
  targetCapability: Capability,
  contributes: Schema.optional(BindingContribution),
});

export type BindingKind = typeof BindingKind.Type;
export type Mount = typeof Mount.Type;
export type EnvironmentRequirement = typeof EnvironmentRequirement.Type;
export type ValidationRule = typeof ValidationRule.Type;
export type BindingContribution = typeof BindingContribution.Type;
export type Binding = typeof Binding.Type;
