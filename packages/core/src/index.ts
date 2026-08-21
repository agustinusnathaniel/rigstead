/**
 * @klyro/core — canonical schemas and pure domain model for Klyro.
 *
 * This package is environment-free: no Node built-ins, no CLI frameworks, no
 * browser or framework imports. Effect Schema is the single canonical
 * validation layer; there is no Zod anywhere.
 */

// Canonical schemas
export * from "./schema/version.ts";
export * from "./schema/primitives.ts";
export * from "./schema/provider.ts";
export * from "./schema/binding.ts";
export * from "./schema/stack-spec.ts";
export * from "./schema/resolved-stack.ts";
export * from "./schema/deployment-plan.ts";
export * from "./schema/artifact-set.ts";

// Parsing and serialization
export * from "./schema/parse.ts";
export * from "./schema/serialize.ts";

// Pure resolution
export * from "./resolve.ts";
