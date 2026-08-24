/**
 * `create` selections: the plain input data both input flows produce
 * (US-01: "prompt results are converted to plain input data before entering
 * the application workflow"; Global AC: interactive and file-based flows
 * produce IDENTICAL canonical artifacts).
 *
 * Two collectors feed one model:
 * - {@link selectionsFromFlags} — non-interactive/CI path (full flag parity),
 * - {@link collectSelectionsInteractively} — Clack wizard (injectable IO).
 *
 * Both then share {@link buildStackSpecInput} + the canonical decoder, so the
 * generated `klyro.yaml` bytes depend ONLY on the selections, never on how
 * they were collected. Values are not validated against catalog membership
 * here: unknown providers fail later through the shared decoder and resolver
 * with stable diagnostics (`KL-CFG-*` / `KL-RES-*`), exactly like file-based
 * input.
 */
import { decodeUnknownResult, formatIssueMessage } from "@klyro/core/schema/parse";
import type { Binding } from "@klyro/core/schema/binding";
import type { ProviderDescriptor } from "@klyro/core/schema/provider";
import { StackSpec } from "@klyro/core/schema/stack-spec";
import { ConfigDecodeError } from "@klyro/platform-node/yaml/load-stack-spec";
import { UsageError } from "#app/usage.ts";
import { Result } from "effect";
import {
  interfaceCandidateIds,
  memoryCandidateIds,
  modelProviderIds,
  runtimeOptions,
  type ProviderOption,
} from "#prompts/slots.ts";
import { CANCELLED, type WizardIo } from "#prompts/io.ts";

/** Model routing choices collected by either flow. */
export interface ModelSelectionInput {
  readonly provider: string;
  readonly model: string;
  readonly credentialEnvironment: string;
}

/**
 * The complete set of `create` decisions, in wizard order. `name`/`runtime`
 * are required; the remaining fields carry canonical defaults (built-in
 * memory, no interfaces, no model section).
 */
export interface CreateSelections {
  readonly name: string;
  readonly runtime: string;
  /** External memory provider id, or `null` for the runtime built-in. */
  readonly memory: string | null;
  readonly interfaces: ReadonlyArray<string>;
  /** Model configuration, or `null` to omit the section entirely. */
  readonly model: ModelSelectionInput | null;
}

/* ------------------------- canonical defaults ------------------------- */

/**
 * Per-provider defaults so `--model-provider X` alone yields byte-identical
 * output to accepting the wizard's suggested values for X. The curated v0.1
 * entry mirrors the PRD's illustrative specification; unknown providers fall
 * back to derived identifiers rather than failing here, because the pipeline
 * (not this table) is the authority on validity.
 */
const DEFAULT_MODEL_SELECTIONS: Record<string, { model: string; credentialEnvironment: string }> = {
  openrouter: { model: "anthropic/example-model", credentialEnvironment: "OPENROUTER_API_KEY" },
};

export function defaultModelFor(providerId: string): ModelSelectionInput {
  const curated = DEFAULT_MODEL_SELECTIONS[providerId];
  if (curated !== undefined) {
    return { provider: providerId, ...curated };
  }
  return {
    provider: providerId,
    model: `${providerId}/default-model`,
    credentialEnvironment: `${providerId.toUpperCase().replaceAll("-", "_")}_API_KEY`,
  };
}

/** Normalize free-form model fields identically for flags and prompt answers. */
function normalizeModelSelection(input: ModelSelectionInput): ModelSelectionInput {
  return {
    provider: input.provider.trim().toLowerCase(),
    model: input.model.trim(),
    credentialEnvironment: input.credentialEnvironment.trim(),
  };
}

/** Memory/model-provider flag vocabulary meaning "skip / built-in". */
export const SKIP_FLAGS: ReadonlyArray<string> = ["builtin", "built-in", "none"];

/* --------------------------- spec construction -------------------------- */

/** Build the plain (pre-decode) document a selection set represents. */
export function buildStackSpecInput(
  selections: Omit<CreateSelections, "name" | "runtime"> & {
    name?: string | undefined;
    runtime?: string | undefined;
  },
): unknown {
  return {
    apiVersion: "klyro.dev/v1alpha1",
    kind: "AgentStack",
    metadata: { name: selections.name },
    spec: {
      runtime: { provider: selections.runtime },
      ...(selections.memory === null ? {} : { memory: { provider: selections.memory } }),
      interfaces: selections.interfaces.map((provider) => ({ provider })),
      ...(selections.model === null
        ? {}
        : {
            model: {
              provider: selections.model.provider,
              model: selections.model.model,
              credential: { environment: selections.model.credentialEnvironment },
            },
          }),
      deployment: { renderer: "compose" },
    },
  };
}

const decodeSpec = decodeUnknownResult(StackSpec);

/**
 * Decode complete selections through THE canonical decoder (the same one
 * file-based input uses), attributing failures to the file being written.
 */
export function buildStackSpec(
  selections: CreateSelections,
  sourcePath: string,
): Result.Result<StackSpec, ConfigDecodeError> {
  const decoded = decodeSpec(buildStackSpecInput(selections));
  if (decoded._tag === "Failure") {
    return Result.fail(
      new ConfigDecodeError({
        path: sourcePath,
        issueMessage: formatIssueMessage(decoded.failure),
      }),
    );
  }
  return Result.succeed(decoded.success);
}

/** Best-effort kebab-case suggestion from a directory basename (prompt only). */
export function suggestStackName(directoryBaseName: string): string | undefined {
  const suggested = directoryBaseName
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-+|-+$/g, "");
  return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(suggested) ? suggested : undefined;
}

/* ------------------------------ flag flow ------------------------------ */

/** Parsed `create` command flags (citty arg shape). */
export interface CreateFlagValues {
  readonly dir?: string | undefined;
  readonly runtime?: string | undefined;
  readonly memory?: string | undefined;
  readonly interfaces?: string | undefined;
  readonly modelProvider?: string | undefined;
  readonly model?: string | undefined;
  readonly credentialEnv?: string | undefined;
  readonly name?: string | undefined;
  readonly yes?: boolean | undefined;
}

function splitInterfaces(raw: string): Array<string> {
  return raw
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry.length > 0);
}

/** Flag values interpreted against the canonical defaults. */
export interface PartialSelections {
  readonly name: string | undefined;
  readonly runtime: string | undefined;
  readonly memory: string | null;
  readonly interfaces: ReadonlyArray<string>;
  readonly model: ModelSelectionInput | null;
}

/**
 * Interpret flags as selections. Cross-flag mistakes (model options without a
 * provider) are usage errors; unknown provider IDs pass through untouched so
 * the shared decoder/resolver produce the stable diagnostics.
 *
 * `name`/`runtime` stay `undefined` when their flags are absent — callers
 * decide whether that is an error (non-TTY) or prompt material.
 */
export function selectionsFromFlags(flags: CreateFlagValues): PartialSelections {
  if (
    (flags.model !== undefined || flags.credentialEnv !== undefined) &&
    flags.modelProvider === undefined
  ) {
    throw new UsageError("--model/--credential-env require --model-provider.");
  }

  const memoryRaw = flags.memory?.trim().toLowerCase();
  const memory =
    memoryRaw === undefined || memoryRaw.length === 0 || SKIP_FLAGS.includes(memoryRaw)
      ? null
      : memoryRaw;

  let model: ModelSelectionInput | null = null;
  const providerRaw = flags.modelProvider?.trim().toLowerCase();
  if (providerRaw !== undefined && providerRaw.length > 0 && !SKIP_FLAGS.includes(providerRaw)) {
    const defaults = defaultModelFor(providerRaw);
    model = normalizeModelSelection({
      provider: providerRaw,
      model: flags.model ?? defaults.model,
      credentialEnvironment: flags.credentialEnv ?? defaults.credentialEnvironment,
    });
  }

  return {
    name: flags.name?.trim(),
    runtime: flags.runtime?.trim().toLowerCase(),
    memory,
    interfaces: flags.interfaces === undefined ? [] : splitInterfaces(flags.interfaces),
    model,
  };
}

/* ---------------------------- interactive flow ---------------------------- */

function optionFor(descriptors: ReadonlyArray<ProviderDescriptor>, id: string): ProviderOption {
  const descriptor = descriptors.find((candidate) => candidate.id === id);
  return { value: id, label: descriptor?.displayName ?? id, hint: descriptor?.description };
}

/**
 * The Clack wizard (US-01). Only flag-absent fields are prompted; provided
 * flags pre-seed their answers. Every answer is plain data by the time this
 * function returns. Resolves to {@link CANCELLED} when the user aborts any
 * prompt.
 */
export async function collectSelectionsInteractively(
  io: WizardIo,
  descriptors: ReadonlyArray<ProviderDescriptor>,
  bindings: ReadonlyArray<Binding>,
  flags: CreateFlagValues,
  suggestions: { readonly name?: string | undefined },
): Promise<CreateSelections | typeof CANCELLED> {
  const seeded = selectionsFromFlags(flags);
  io.intro("Klyro stack creation");

  let name = seeded.name;
  if (name === undefined) {
    const answer = await io.text({
      message: "Project name (used in generated files):",
      initialValue: suggestions.name,
      validate: (value) =>
        (value ?? "").trim().length === 0 ? "A project name is required." : undefined,
    });
    if (answer === CANCELLED) return CANCELLED;
    name = answer.trim();
  }

  let runtime = seeded.runtime;
  if (runtime === undefined) {
    const options = runtimeOptions(descriptors);
    const answer = await io.select({
      message: "Agent runtime:",
      options,
      initialValue: options[0]?.value ?? null,
    });
    if (answer === CANCELLED) return CANCELLED;
    if (answer === null) {
      // Unreachable while the catalog lists at least one runtime option.
      throw new UsageError("No runtime providers are available in the catalog.");
    }
    runtime = answer;
  }
  runtime = runtime.toLowerCase();

  let memory = seeded.memory;
  if (flags.memory === undefined) {
    const externals = memoryCandidateIds(descriptors, bindings, runtime);
    const answer = await io.select({
      message: "Memory backend:",
      options: [
        { value: null, label: "Built-in memory", hint: "No external memory service." },
        ...externals.map((id) => optionFor(descriptors, id)),
      ],
      initialValue: memory,
    });
    if (answer === CANCELLED) return CANCELLED;
    memory = answer;
  }

  let interfaces = seeded.interfaces;
  if (flags.interfaces === undefined) {
    const candidates = interfaceCandidateIds(
      descriptors,
      bindings,
      runtime,
      memory === null ? [] : [memory],
    );
    if (candidates.length > 0) {
      const answer = await io.multiselect({
        message: "Interfaces (space to toggle, enter to confirm):",
        options: candidates.map((id) => optionFor(descriptors, id)),
        initialValues: [...interfaces],
      });
      if (answer === CANCELLED) return CANCELLED;
      interfaces = [...answer];
    } else {
      interfaces = [];
    }
  }

  let model = seeded.model;
  if (flags.modelProvider === undefined && modelProviderIds(descriptors).length > 0) {
    const providers = modelProviderIds(descriptors);
    const answer = await io.select({
      message: "Model provider:",
      options: [
        { value: null, label: "Skip model configuration", hint: "Omit the model section." },
        ...providers.map((id) => optionFor(descriptors, id)),
      ],
      initialValue: model?.provider ?? null,
    });
    if (answer === CANCELLED) return CANCELLED;
    if (answer === null) {
      model = null;
    } else {
      const defaults = defaultModelFor(answer);
      const modelAnswer = await io.text({
        message: "Model identifier:",
        initialValue: defaults.model,
        validate: (value) =>
          (value ?? "").trim().length === 0 ? "A model identifier is required." : undefined,
      });
      if (modelAnswer === CANCELLED) return CANCELLED;
      const envAnswer = await io.text({
        message: "Credential environment variable name:",
        initialValue: defaults.credentialEnvironment,
        validate: (value) =>
          /^[A-Z][A-Z0-9_]*$/.test((value ?? "").trim())
            ? undefined
            : "Use UPPER_SNAKE_CASE (e.g. OPENROUTER_API_KEY).",
      });
      if (envAnswer === CANCELLED) return CANCELLED;
      model = normalizeModelSelection({
        provider: answer,
        model: modelAnswer,
        credentialEnvironment: envAnswer,
      });
    }
  }

  io.outro(`Ready to generate the project for "${name}".`);
  return { name, runtime, memory, interfaces, model };
}
