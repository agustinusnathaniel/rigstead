/**
 * Specification versioning.
 *
 * Serialized specifications carry an explicit API version and kind so future
 * migrations can be expressed as explicit transformations between known
 * versions (Effect Schema Policy rules 7 and 8).
 */
import { Schema } from "effect";

/** The initial specification version. */
export const ApiVersion = Schema.Literal("klyro.dev/v1alpha1");

/** The only top-level document kind in v0.1. */
export const SpecKind = Schema.Literal("AgentStack");

export type ApiVersion = typeof ApiVersion.Type;
export type SpecKind = typeof SpecKind.Type;
