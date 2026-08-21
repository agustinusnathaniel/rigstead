/**
 * CLI application context: THE composition point of the curated world
 * (ADR-0005 IMP-003). Everything the commands need that is curated, not
 * computed, is sourced here from `@klyro/catalog` and handed to the shared
 * platform shell:
 *
 * - descriptors + bindings -> the resolver's catalog (`StackCatalog`),
 * - the curated v0.1 Compose deployment profile -> `composeGenerateStages`.
 *
 * The assignment below doubles as the compile-time pin that the catalog's
 * structurally-typed profile satisfies the Compose planner's
 * `ComposeDeploymentProfile` contract: if the two shapes ever drift, `vp
 * check` fails HERE, at the only place they are allowed to meet.
 */
import { readFileSync } from "node:fs";
import { v01Bindings, v01Descriptors } from "@klyro/catalog/catalog";
import { v01ComposeDeploymentProfile } from "@klyro/catalog/deployment-profile";
import type { Binding } from "@klyro/core/schema/binding";
import type { ProviderDescriptor } from "@klyro/core/schema/provider";
import type { ComposeDeploymentProfile } from "@klyro/renderer-compose/model/profile";
import {
  defaultPipeline,
  type GenerateStages,
  type StackPipeline,
} from "@klyro/platform-node/app/shell";

/** Compile-time compatibility pin: catalog profile == planner contract. */
const composeProfile: ComposeDeploymentProfile = v01ComposeDeploymentProfile;

/** The curated deployment profile handed to the generation workflow. */
export function curatedComposeProfile(): ComposeDeploymentProfile {
  return composeProfile;
}

/** The curated catalog as the shell's injected knowledge base. */
export const cliCatalog = {
  descriptors: v01Descriptors as ReadonlyArray<ProviderDescriptor>,
  bindings: v01Bindings as ReadonlyArray<Binding>,
};

/**
 * The full production pipeline: load -> validate -> resolve plus the Compose
 * plan/render/write stages over the curated deployment profile.
 */
export function cliPipeline(): StackPipeline & { readonly generate: GenerateStages } {
  const pipeline = defaultPipeline(cliCatalog, { profile: composeProfile });
  if (pipeline.generate === undefined) {
    throw new Error("internal: the CLI pipeline must always carry generation stages");
  }
  return pipeline as StackPipeline & { readonly generate: GenerateStages };
}

/** The validate-only pipeline (never touches generation stages). */
export function cliValidatePipeline(): StackPipeline {
  return defaultPipeline(cliCatalog);
}

/** Package version, surfaced by `klyro --version` (single source of truth). */
export function cliVersion(): string {
  // Read synchronously once at the process edge. The manifest cannot be
  // addressed by a fixed relative path: from sources it lives three levels
  // up (apps/cli/package.json), from packed output one level up
  // (<install>/node_modules/@klyro/cli/package.json). Walking upward until
  // the @klyro/cli manifest is found covers source trees, npm/pnpm installs,
  // and npx/dlx caches alike.
  let directory = new URL(".", import.meta.url);
  for (let depth = 0; depth < 10; depth += 1) {
    try {
      const parsed: unknown = JSON.parse(readFileSync(new URL("package.json", directory), "utf8"));
      if (
        typeof parsed === "object" &&
        parsed !== null &&
        "name" in parsed &&
        (parsed as { name: unknown }).name === "@klyro/cli"
      ) {
        const version = "version" in parsed ? (parsed as { version: unknown }).version : undefined;
        return typeof version === "string" && version.length > 0 ? version : "0.0.0";
      }
    } catch {
      // No manifest at this level; keep walking up.
    }
    const parent = new URL("..", directory);
    if (parent.href === directory.href) break;
    directory = parent;
  }
  return "0.0.0";
}
