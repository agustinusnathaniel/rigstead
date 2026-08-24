/**
 * Shared scalar primitives used across the canonical schemas.
 *
 * Everything here is pure: identifiers are validated with patterns and brands,
 * no environment or platform dependency exists.
 */
import type { Brand } from "effect/Brand";
import { Schema } from "effect";

/** Lowercase kebab-case identifier (`agent-runtime`, `hermes-webui`). */
const kebabPattern = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

/** Stable semantic feature provided or required by a provider. */
export const Capability = Schema.NonEmptyString.pipe(
  Schema.check(Schema.isPattern(kebabPattern)),
  Schema.brand("Capability"),
);

/** Unique stable identifier of a provider descriptor. */
export const ProviderId = Schema.NonEmptyString.pipe(
  Schema.check(Schema.isPattern(kebabPattern)),
  Schema.brand("ProviderId"),
);

/** Human-authored stack name (DNS-label shaped). */
export const StackName = Schema.NonEmptyString.pipe(
  Schema.check(Schema.isPattern(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/)),
  Schema.brand("StackName"),
);

/** Name of an environment variable referenced by a credential or service. */
export const EnvironmentVariableName = Schema.NonEmptyString.pipe(
  Schema.check(Schema.isPattern(/^[A-Z][A-Z0-9_]*$/)),
  Schema.brand("EnvironmentVariableName"),
);

/**
 * Secret reference: names the environment variable that holds a secret at
 * deploy time. Secret values themselves never appear in a specification.
 */
export const SecretReference = Schema.Struct({
  environment: EnvironmentVariableName,
});

/**
 * Project-relative POSIX path safe for artifact targets: no absolute paths,
 * no empty or dot segments, no traversal outside the project root.
 */
const isSafeRelativePath = (value: string): boolean => {
  if (value.length === 0 || value.startsWith("/") || value.includes("\\")) {
    return false;
  }
  return value.split("/").every((segment) => segment !== "" && segment !== "." && segment !== "..");
};

export const ArtifactPath = Schema.NonEmptyString.pipe(
  Schema.refine((value): value is string & Brand<"ArtifactPath"> => isSafeRelativePath(value)),
);

/**
 * Absolute POSIX path inside a service container or volume mount
 * (e.g. `/data`). Distinct from {@link ArtifactPath}, which is relative to the
 * generated project root.
 */
export const ContainerPath = Schema.NonEmptyString.pipe(
  Schema.check(Schema.isPattern(/^\/[^\0]*$/)),
  Schema.brand("ContainerPath"),
);

/** TCP/UDP port number. */
export const PortNumber = Schema.Natural.pipe(
  Schema.refine((value): value is number => value >= 1 && value <= 65535),
);

export type Capability = typeof Capability.Type;
export type ProviderId = typeof ProviderId.Type;
export type StackName = typeof StackName.Type;
export type EnvironmentVariableName = typeof EnvironmentVariableName.Type;
export type SecretReference = typeof SecretReference.Type;
export type ArtifactPath = typeof ArtifactPath.Type;
export type ContainerPath = typeof ContainerPath.Type;
export type PortNumber = typeof PortNumber.Type;
