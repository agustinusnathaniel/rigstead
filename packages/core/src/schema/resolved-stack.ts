/**
 * `ResolvedStack`: a deployment-neutral representation of selected providers,
 * chosen bindings, transitive dependencies, normalized configuration,
 * required secrets, warnings, and unresolved conflicts.
 *
 * This is not Docker Compose (Architecture Principle 8); rendering to a
 * deployment target happens later.
 */
import { Schema } from "effect";
import { BindingContribution } from "#schema/binding.ts";
import { Capability, ProviderId, SecretReference } from "#schema/primitives.ts";
import { ModelSelection } from "#schema/stack-spec.ts";

/** A binding chosen during resolution. */
export const ChosenBinding = Schema.Struct({
  integration: ProviderId,
  runtime: ProviderId,
  targetCapability: Capability,
  bindingId: Schema.NonEmptyString,
  contributes: Schema.optional(BindingContribution),
});

/** A conflict the resolver could not resolve; must fail loudly (AD-022). */
export const ResolutionConflict = Schema.Struct({
  code: Schema.NonEmptyString,
  message: Schema.String,
  providers: Schema.Array(ProviderId),
});

/** The complete deployment-neutral resolution result. */
export const ResolvedStack = Schema.Struct({
  stackName: Schema.NonEmptyString,
  /** Explicit model routing is preserved for deployment renderers. */
  model: Schema.optional(ModelSelection),
  selectedProviders: Schema.Array(ProviderId),
  chosenBindings: Schema.Array(ChosenBinding),
  transitiveDependencies: Schema.Array(ProviderId),
  normalizedConfiguration: Schema.Record(
    Schema.String,
    Schema.Record(Schema.String, Schema.Unknown),
  ),
  requiredSecrets: Schema.Array(SecretReference),
  warnings: Schema.Array(Schema.String),
  unresolvedConflicts: Schema.Array(ResolutionConflict),
});

export type ChosenBinding = typeof ChosenBinding.Type;
export type ResolutionConflict = typeof ResolutionConflict.Type;
export type ResolvedStack = typeof ResolvedStack.Type;
