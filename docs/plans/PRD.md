# Klyro Product Requirements Document and Technical Plan

**Working name:** Klyro  
**Document status:** Source-of-truth planning draft  
**Target milestone:** v0.1  
**Implementation status:** v0.1 implementation and release hardening in progress
**Primary language:** TypeScript  
**Repository model:** pnpm workspace monorepo  
**Unified toolchain:** Vite+  
**Last updated:** August 21, 2026  
**Supersedes:** All previous Klyro planning drafts

---

# 1. Executive Summary

## Problem Statement

Self-hosted AI agent runtimes are increasingly composable, but their integrations, configuration formats, dependencies, persistence requirements, and deployment conventions remain fragmented and runtime-specific.

A user may express a simple intent such as:

```text
Run Hermes with Mnemosyne memory, Telegram, a WebUI, and OpenRouter.
```

Implementing that intent requires knowing:

- which integrations are native to the selected runtime,
- which protocols or plugins connect them,
- which supporting services are required,
- which environment variables and persistent volumes must exist,
- which combinations are incompatible,
- and how to express the result as deployable infrastructure.

Existing Compose collections and service launchers can start containers together, but Klyro’s intended value is determining whether components work together correctly and generating a portable, reproducible project that encodes those semantics.

## Proposed Solution

Klyro is a CLI-first declarative compiler and project generator for self-hosted AI agent stacks.

A user supplies or interactively constructs a portable `StackSpec`. Klyro then:

1. decodes and validates the specification,
2. resolves provider capabilities and runtime-specific bindings,
3. reports compatibility failures with structured diagnostics,
4. produces a deterministic deployment plan,
5. renders Docker Compose and supporting configuration,
6. writes a project that remains usable without Klyro.

The primary product responsibility is:

> Convert a portable agent-stack specification into a validated, deterministic deployment plan and deployable artifacts.

Klyro is not an agent runtime, container control plane, workflow engine, secret manager, or generic self-hosting platform.

## Product Positioning

Recommended description:

> **Klyro is a composable stack generator for self-hosted AI agents. Choose a runtime and integrations, validate compatibility, and generate a reproducible deployment you own.**

Short positioning:

> **Better-T-Stack for self-hosted AI agents.**

Technical positioning:

> **A declarative integration compiler for self-hosted agent stacks.**

Klyro differentiates through:

- runtime-specific integration semantics,
- portable configuration as the primary artifact,
- explicit capabilities and bindings,
- deterministic generation,
- curated support rather than catalog size,
- shared business logic across CLI, automation, and a future web configurator,
- no required daemon or hosted Klyro service.

## Architectural Baseline

The adopted v0.1 technology direction is:

```text
Language                  TypeScript
Runtime baseline          Node.js LTS
Package manager           pnpm
Repository model          pnpm workspace monorepo

Unified toolchain          Vite+
Monorepo orchestration     Vite+ Run
Library/CLI packaging      Vite+ Pack, powered by tsdown
Future web build           Vite+ Build
Testing                    Vite+ Test, powered by Vitest
Lint/format/type-check     Vite+ Check

CLI command routing        Citty
Interactive CLI UX         @clack/prompts
Application runtime        Effect v4 beta, used selectively
Canonical schemas          Effect Schema
Domain logic               Mostly pure TypeScript

Configuration format       YAML
Initial renderer           Docker Compose
Distribution               npm, pnpm dlx, and npx initially
```

Vite+ is the monorepo’s unified development and packaging toolchain. It provides task orchestration, caching, testing, checking, application builds, and tsdown-powered package builds under one project-local toolchain. [Vite+ overview](https://viteplus.dev/guide/)

Vite+ supports root monorepo configuration, package-specific overrides, workspace-aware task execution, dependency ordering, recursive execution, and pnpm-style package filtering. [Vite+ monorepo documentation](https://viteplus.dev/guide/monorepo), [Vite+ Run documentation](https://viteplus.dev/guide/run)

Vite+ Pack builds publishable libraries and command-line packages with tsdown, including declaration generation, multiple formats, source maps, watch mode, and optional standalone executable support. [Vite+ Pack documentation](https://viteplus.dev/guide/pack)

Citty remains the command-routing layer. Its official project describes a lightweight CLI builder based on Node’s native argument parser. [Citty repository](https://github.com/unjs/citty)

Clack remains the interactive presentation layer. `@clack/prompts` provides opinionated prompt components while `@clack/core` provides lower-level primitives. [Clack repository](https://github.com/bombshell-dev/clack)

Effect v4 is adopted as the application and effect runtime, but not as the default representation for every domain concept. Effect’s official repository currently identifies v4 as beta. [Effect repository](https://github.com/Effect-TS/effect)

The architectural rule is:

> **Klyro uses Effect for effects, dependencies, typed failures, and application workflows—not for domain modeling by default.**

The CLI system under `effect/unstable/cli` is not adopted for v0.1. Citty and Clack remain deliberately independent from Effect’s unstable CLI APIs.

## Success Criteria

Klyro v0.1 is successful when:

1. Every supported v0.1 combination can be expressed through both interactive CLI input and a checked-in YAML specification.
2. Interactive and non-interactive flows produce the same canonical `StackSpec`, `ResolvedStack`, deployment plan, and generated artifacts.
3. Every supported fixture produces byte-identical normalized artifacts across repeated generation runs on the same Klyro version.
4. Every unsupported fixture fails before files are written and returns a stable, actionable diagnostic.
5. Generated projects pass `docker compose config` validation and remain usable without Klyro.
6. No generated secret value is written to tracked configuration.
7. The shared core contains no imports from Citty, Clack, browser UI frameworks, or Node-only infrastructure.
8. All publishable libraries and the CLI build successfully using Vite+ Pack.
9. Monorepo build, test, and check tasks execute in dependency order through Vite+ Run.
10. A second runtime can be added after v0.1 without replacing the core specification, resolver, or deployment-plan model.

---

# 2. User Experience & Functionality

## User Personas

### Self-hoster

Wants to run an agent stack without manually reconciling several unrelated configuration systems.

### Agent developer

Wants repeatable local and remote environments that can be reviewed, versioned, and regenerated.

### Platform or DevOps engineer

Wants a machine-readable specification, deterministic artifacts, compatibility validation, and predictable automation behavior.

### Klyro provider contributor

Wants to add a runtime or integration through documented descriptors, bindings, schemas, and contract tests rather than modifying every command or renderer.

### Future web-configurator user

Wants to construct the same stack visually without the web application maintaining a second compatibility engine.

## Primary User Flow

```text
Choose interactive or file-based input
                │
                ▼
       Construct unknown input
                │
                ▼
       Decode with Effect Schema
                │
                ▼
          Normalize defaults
                │
                ▼
 Resolve capabilities and bindings
                │
        ┌───────┴────────┐
        │                │
    Invalid          Compatible
        │                │
        ▼                ▼
 Diagnostics       Deployment plan
                         │
                         ▼
                  Render artifacts
                         │
                         ▼
                 Review and write
```

## v0.1 Product Scope

### Supported runtime

- Hermes

### Supported memory choices

- Hermes built-in memory
- Mnemosyne

### Supported interfaces

- Telegram
- Hermes-compatible WebUI

### Model configuration

Klyro exposes the minimum model-provider and model-selection fields required by Hermes.

The v0.1 product does not introduce a model-provider marketplace or attempt to normalize every model provider. Credentials must be represented as environment-variable references rather than secret values embedded in `klyro.yaml`.

### Deployment renderer

- Docker Compose

Running the generated Compose project locally is an execution context, not a separate deployment target.

### Required commands

```bash
klyro create
klyro validate
klyro plan
klyro generate
```

A future `klyro up` command may be added as a thin convenience wrapper around the generated Compose project. It is not required for the core v0.1 acceptance gate.

The file-based commands accept the specification path either positionally or
through the documented `--config <path>` alias. Both `--config path` and
`--config=path` are valid; supplying both forms is allowed only when they name
the same path.

## Command Responsibilities

### `klyro create`

Interactively collects selections with Clack and generates a new project.

Expected behavior:

- prompts only when attached to an interactive terminal,
- supports cancellation without a stack trace,
- displays the resulting plan before writing when practical,
- generates the complete project tree, including `klyro.yaml`, as one
  preflighted artifact set (`create` serializes its decoded selections
  canonically),
- refuses destructive overwrites unless explicitly confirmed (`--yes`),
- delegates validation and generation to the shared application layer.

### `klyro validate`

Validates a specification without generating files.

Expected behavior:

- supports human-readable and machine-readable diagnostics,
- distinguishes schema errors from compatibility errors,
- returns a non-zero exit status for invalid input,
- performs no project writes.

### `klyro plan`

Resolves a valid specification and displays what Klyro would generate.

The plan must identify:

- selected providers,
- chosen integration bindings,
- supporting services,
- required environment-variable names,
- ports,
- volumes,
- configuration files,
- warnings,
- resulting artifacts.

`plan` performs no writes of any kind. Its artifact report is a deterministic manifest: for each planned artifact, the target path, an action (`create`, `overwrite`, or `skip`), and a unified diff of intended content versus current on-disk state (an empty diff for `create`). Plan output must be byte-stable across repeated runs on identical inputs.

### `klyro generate`

Generates artifacts from an existing specification.

Expected behavior:

- is non-interactive when all required data is present,
- validates before writing,
- includes the validated `klyro.yaml` source text in the output directory so
  the generated project remains portable when the source path is elsewhere;
  comments, formatting, and line endings are preserved exactly,
- produces deterministic output,
- supports a safe preview or dry-run path,
- rejects unsafe paths and unapproved overwrites; `--overwrite-owned` is
  limited to managed files and `--force` is required for foreign destinations,
- skips exact byte matches while treating a conflicting canonical source
  artifact as an explicit overwrite decision,
- leaves unrelated files untouched.

## Generated Project

A representative generated project is:

```text
my-agent/
├── klyro.yaml
├── compose.yaml
├── .env.example
├── .gitignore
├── README.md
└── config/
    ├── hermes/
    │   └── ...
    └── integrations/
        └── ...
```

Requirements:

- `klyro.yaml` is the portable source specification.
- `compose.yaml` is structured output, not concatenated YAML fragments.
- `.env.example` contains names and documentation, not live secrets.
- `.env` is ignored by default.
- generated documentation explains startup, required variables, persistence, and regeneration.
- the project can be operated with ordinary Docker Compose after generation.

## Illustrative Stack Specification

The exact schema is finalized during the schema milestone, but the logical shape must remain equivalent to:

```yaml
apiVersion: klyro.dev/v1alpha1
kind: AgentStack

metadata:
  name: personal-agent

spec:
  runtime:
    provider: hermes

  memory:
    provider: mnemosyne

  interfaces:
    - provider: telegram
    - provider: hermes-webui

  model:
    provider: openrouter
    model: anthropic/example-model
    credential:
      environment: OPENROUTER_API_KEY

  deployment:
    renderer: compose
```

The versioned schema must support future migrations without silently changing the meaning of an existing specification.

## User Stories and Acceptance Criteria

### US-01: Interactive project creation

As a self-hoster, I want guided prompts so that I can create a supported stack without knowing Klyro’s schema.

Acceptance criteria:

- `klyro create` uses Citty for command routing and Clack for prompts.
- cancellation exits cleanly and does not write a partial project,
- prompt results are converted to plain input data before entering the application workflow,
- the generated `klyro.yaml` passes the same decoder used by file-based input,
- no compatibility rule exists only inside a prompt.

### US-02: File-based and automated generation

As a platform engineer, I want to generate from a checked-in specification so that creation can be reviewed and automated.

Acceptance criteria:

- `klyro generate --config <path>` does not require a TTY,
- missing required values result in structured errors rather than prompts,
- the command does not mix progress styling into machine-readable output,
- repeating the command with identical inputs produces identical normalized artifacts.

### US-03: Compatibility validation

As a user, I want to know why a combination is unsupported before Klyro writes files.

Acceptance criteria:

- schema, provider, binding, and resolution failures have distinct stable error codes,
- errors identify the relevant field or selected provider,
- incompatible selections include an explanation and supported alternative when known,
- no files are written after a failed validation or resolution step.

### US-04: Plan inspection

As an operator, I want to inspect the resolved topology before generation.

Acceptance criteria:

- the plan identifies the chosen runtime-specific binding,
- implicit supporting services are visible,
- required secrets are listed by environment-variable name only,
- machine-readable plan output is available without terminal decoration,
- each planned artifact is reported with its target path, an action (`create`, `overwrite`, or `skip`), and a unified diff against current on-disk state,
- repeated plan runs on identical inputs produce byte-identical output,
- the plan representation is deployment-neutral before rendering.

### US-05: Portable generated infrastructure

As a self-hoster, I want the generated stack to remain usable if Klyro is removed.

Acceptance criteria:

- the generated stack requires no Klyro daemon or hosted API,
- standard Compose commands can operate it,
- generated documentation describes direct operation,
- provider images and configuration are explicit and inspectable.

### US-06: Safe regeneration

As a developer, I want predictable regeneration without losing manual work.

Acceptance criteria:

- Klyro identifies files it owns,
- overwrites require an explicit safe policy,
- unexpected existing files are preserved,
- partial writes do not leave an apparently successful project,
- output changes are reviewable through ordinary version control.

### US-07: Provider contribution

As a contributor, I want to add an integration without editing every layer of the application.

Acceptance criteria:

- a provider has a documented descriptor and configuration schema,
- runtime-specific behavior is expressed through bindings,
- contract tests verify the provider definition,
- the provider does not import CLI presentation code,
- adding a provider does not require modifying the Compose renderer unless it introduces a genuinely new rendering concept.

### US-08: Future web configurator parity

As a future web user, I want the visual builder to produce the same result as the CLI.

Acceptance criteria:

- the web application imports the shared core,
- it constructs the same versioned `StackSpec`,
- it does not reimplement compatibility rules,
- a spec generated by the web application can be passed directly to the CLI,
- equivalent input produces equivalent plans and artifacts.

The web application itself is not part of v0.1.

### US-09: Unified monorepo development

As a contributor, I want one consistent toolchain for checking, testing, building, and packaging the repository.

Acceptance criteria:

- the project-local Vite+ version is authoritative,
- `vp check` performs the repository’s standard formatting, linting, and type-checking workflow,
- `vp test` runs the standard test suite,
- `vp run` orchestrates workspace tasks in dependency order,
- `vp pack` builds publishable libraries and the CLI,
- contributors do not need Turborepo or separate tsdown configuration.

## Non-Goals

Klyro v0.x will not be:

- an agent runtime,
- an agent scheduler,
- a long-running daemon,
- a container control plane,
- a Docker monitoring dashboard,
- a generic Compose editor,
- a model gateway or LLM proxy,
- a secret vault,
- a workflow engine,
- an observability platform,
- a Kubernetes operator,
- a service marketplace optimized for provider count,
- a hosted dependency required by generated stacks.

The following are specifically deferred beyond v0.1:

- Coolify or Dokploy API publishing,
- a web configurator,
- an MCP interface,
- a plugin runtime for third-party executable code,
- remote provider-catalog updates,
- standalone native executable distribution,
- automatic migration of arbitrary hand-edited Compose files,
- Effect’s unstable CLI implementation.

Technical non-goals include:

- using Turborepo alongside Vite+,
- maintaining a separate `tsdown.config.ts`,
- maintaining parallel lint, format, test, and task-runner stacks without a demonstrated need,
- depending on Vite+ Pack’s experimental standalone executable mode for v0.1 distribution.

A useful scope rule is:

> If Klyro must remain running after the generated stack starts, the feature requires explicit reconsideration.

---

# 3. AI System Requirements

## AI Usage Boundary

Klyro configures infrastructure for AI agents, but Klyro’s own resolution and generation pipeline must not depend on generative AI.

The following operations must be deterministic:

- specification decoding,
- default normalization,
- provider lookup,
- capability matching,
- binding selection,
- dependency resolution,
- plan generation,
- artifact rendering.

No model call may decide whether a supported combination is valid.

## Tool and External-System Requirements

The core generation path requires:

- local filesystem access,
- environment-variable inspection where explicitly requested,
- YAML parsing and serialization,
- the built-in provider catalog,
- the Docker Compose renderer.

Optional validation may use:

- the local Docker CLI,
- `docker compose config`,
- container-image metadata in later phases.

Basic `validate`, `plan`, and `generate` behavior must not require:

- a Klyro account,
- a hosted Klyro API,
- a model-provider API call,
- network access,
- Docker to be running.

## Provider Knowledge Requirements

Every supported binding must document:

- the runtime capability it requires,
- the integration mechanism it selects,
- required supporting services,
- configuration contributions,
- environment-variable requirements,
- persistence requirements,
- ports and network relationships,
- known incompatibilities,
- the upstream documentation or implementation evidence used to justify support.

“Containers start” is insufficient evidence that an integration is supported.

## Evaluation Strategy

Klyro quality is evaluated using a version-controlled compatibility corpus containing:

- supported specifications,
- unsupported specifications,
- expected normalized specifications,
- expected binding selections,
- expected deployment plans,
- golden generated artifacts,
- stable diagnostic codes.

The release suite must demonstrate:

- every advertised v0.1 combination has a positive fixture,
- every declared incompatibility has a negative fixture,
- the same fixture behaves identically through direct core calls and CLI commands,
- all golden Compose outputs pass structural parsing,
- all complete supported projects pass `docker compose config`,
- repeated generation is deterministic.

A future AI assistant or MCP interface may help users construct a `StackSpec`, but it must pass through the same Effect Schema decoder and resolver. It may not bypass validation.

---

# 4. Technical Specifications

## Architecture Principles

### 1. Compiler, not controller

Klyro transforms intent into artifacts. It does not own the long-running system.

### 2. The portable specification is the primary artifact

Interactive prompts and future visual interfaces are input adapters for the same versioned `StackSpec`.

### 3. Shared core, thin interfaces

CLI, future web, automation, and future MCP integrations must call the same schema, resolver, planner, and renderer contracts.

### 4. Pure TypeScript by default

Provider descriptors, capabilities, bindings, resolution algorithms, deployment planning, and rendering transformations should be ordinary data and pure functions wherever possible.

### 5. Effect at effectful boundaries and workflows

Effect is used where Klyro needs:

- typed failures,
- dependency provisioning,
- filesystem operations,
- environment access,
- subprocess execution,
- HTTP access when later required,
- resource safety,
- retries or concurrency,
- application workflow composition.

### 6. Effect Schema is canonical

Effect Schema replaces Zod. Klyro must not maintain parallel Zod and Effect Schema representations of the same data.

### 7. Effect does not own the user interface

Citty routes commands. Clack collects and presents interactive information. Both remain outside the shared domain core.

### 8. `ResolvedStack` is not Docker Compose

Resolution determines what should exist. Rendering determines how that plan is represented for a deployment target.

### 9. Bindings encode integration semantics

Compatibility is based on capabilities and explicit runtime-specific bindings, not merely pairwise service allowlists.

### 10. Determinism is a product feature

Generated artifacts must not contain incidental timestamps, random identifiers, environment-dependent ordering, or unstable serialization.

### 11. Curated support beats catalog size

A provider is supported only when its binding, configuration, persistence, and test expectations are understood.

### 12. Beta dependencies are isolated

Effect v4 and Vite+ beta usage must be version-pinned, deliberate, test-protected, and upgraded independently.

### 13. One monorepo toolchain

Vite+ owns repository-level task orchestration, checking, testing, application builds, and package builds. Klyro must not add overlapping orchestration or packaging tools without a documented deficiency.

### 14. Package boundaries remain real

A monorepo is not permission to bypass package APIs. Package dependency direction and browser-versus-Node boundaries must remain enforceable.

### 15. Fail loudly on unresolved references

Every StackSpec reference (runtime, memory, interface, provider, capability binding) must resolve against the catalog; unmatched references, unknown fields, and no-op transforms are hard errors reported with stable diagnostics before any filesystem write. Silent skips, empty-result success, and swallowed transform failures are prohibited everywhere in the pipeline. This generalizes the existing guarantees in US-03 and the Global v0.1 Acceptance Criteria that failures precede writes and diagnostics carry stable codes.

## System Architecture

```mermaid
flowchart TD
    CLI["CLI: Citty + Clack"]
    WEB["Future Web Configurator"]
    API["Future Automation or MCP Adapter"]

    SCHEMA["Effect Schema decoding and normalization"]
    SPEC["Canonical StackSpec"]
    RESOLVER["Pure capability and binding resolver"]
    STACK["ResolvedStack"]
    PLANNER["Pure deployment planner"]
    PLAN["DeploymentPlan"]
    RENDERER["Compose renderer"]
    ARTIFACTS["ArtifactSet"]
    WORKFLOW["Effect application workflows"]
    PLATFORM["Filesystem, environment, and process services"]

    CLI --> SCHEMA
    WEB --> SCHEMA
    API --> SCHEMA
    SCHEMA --> SPEC
    SPEC --> RESOLVER
    RESOLVER --> STACK
    STACK --> PLANNER
    PLANNER --> PLAN
    PLAN --> RENDERER
    RENDERER --> ARTIFACTS

    CLI --> WORKFLOW
    WORKFLOW --> SCHEMA
    WORKFLOW --> PLATFORM
    WORKFLOW --> ARTIFACTS
```

## Responsibility Boundaries

| Area           | Primary style                          | Responsibilities                                           | Must not contain                                    |
| -------------- | -------------------------------------- | ---------------------------------------------------------- | --------------------------------------------------- |
| CLI            | Citty, Clack, thin TypeScript adapters | routing, prompts, terminal presentation, exit mapping      | compatibility rules, filesystem implementation      |
| Schema         | Effect Schema                          | decoding, validation, normalization, versioning            | CLI presentation                                    |
| Domain         | Pure TypeScript                        | capabilities, bindings, resolution, invariants             | filesystem, environment, process execution          |
| Application    | Effect workflows                       | orchestration, typed failures, dependency requirements     | Clack prompts, renderer-specific domain assumptions |
| Infrastructure | Effect services and layers             | filesystem, environment, process, optional HTTP            | product-selection rules                             |
| Catalog        | Plain descriptors and bindings         | curated provider knowledge                                 | terminal behavior                                   |
| Renderer       | Pure TypeScript where practical        | deployment-plan-to-artifact conversion                     | runtime selection logic                             |
| Vite+          | Repository tooling                     | workspace tasks, tests, checks, builds, packaging, caching | product or runtime behavior                         |
| Future web     | Web framework adapter                  | visual input and presentation                              | duplicated schema or resolver                       |

## Core Data Model

### `StackSpec`

Versioned portable user intent.

Contains selected runtime, integrations, relevant configuration, and renderer choice. It must not contain resolved container topology.

### `ProviderDescriptor`

Shared metadata envelope:

```text
id
kind
display name
description
status
configuration schema
provided capabilities
required capabilities
documentation references
```

Provider categories remain distinct:

```text
Runtime
Integration
Service
Renderer
Publisher (future)
```

Klyro must not force every category into one behavior-heavy `Component` abstraction.

### `Capability`

A stable semantic feature provided or required by a provider.

Examples:

```text
agent-runtime
hermes-memory-provider
mcp-client
telegram-gateway
http-agent-api
persistent-plugin-directory
```

### `Binding`

An explicit mechanism connecting an integration to a compatible runtime capability.

Illustrative bindings for one memory provider could include:

```text
Hermes       -> native memory-provider binding
Pi           -> runtime extension binding
OpenClaw     -> native provider binding
Generic      -> MCP binding
```

A binding may contribute:

- configuration,
- dependencies,
- services,
- environment requirements,
- mounts,
- warnings,
- validation rules.

### `ResolvedStack`

A deployment-neutral representation of:

- selected providers,
- chosen bindings,
- transitive dependencies,
- normalized configuration,
- required secrets,
- warnings,
- unresolved conflicts.

### `DeploymentPlan`

An explicit renderer-ready plan containing:

- logical services,
- configuration documents,
- environment references,
- networks,
- volumes,
- ports,
- startup relationships,
- artifact intents.

### `ArtifactSet`

An ordered collection of paths and byte content to be previewed or written.

Artifact rendering must complete before mutation begins so failures do not leave half-generated projects.

## Effect Schema Policy

Effect Schema is the canonical schema and runtime-validation layer for:

- raw YAML input,
- `StackSpec`,
- provider configuration,
- provider descriptors loaded as data,
- versioned serialized plans where exposed,
- machine-readable diagnostics where applicable.

Rules:

1. Decode all external input from `unknown`.
2. Derive TypeScript types from canonical schemas where appropriate.
3. Normalize defaults in one documented stage.
4. Reject unknown or misspelled fields unless a schema explicitly permits them.
5. Preserve field paths in validation diagnostics.
6. Never duplicate the same contract in Zod.
7. Version serialized specifications explicitly.
8. Add migrations as explicit transformations between known versions.
9. Do not make JSON Schema export a v0.1 requirement if it requires an unstable Effect API.
10. Keep domain algorithms as plain functions over decoded values.

## Selective Effect v4 Policy

Effect is prominent in `application/` and `infrastructure/`, not universally throughout the repository.

A representative workflow is:

```text
read input
  ↓
decode and normalize
  ↓
resolve stack
  ↓
build deployment plan
  ↓
render complete ArtifactSet
  ↓
check write policy
  ↓
write atomically
```

Representative typed errors include:

```text
ConfigReadError
ConfigDecodeError
UnsupportedSpecVersionError
ProviderNotFoundError
UnsupportedBindingError
ResolutionConflictError
PlanError
RenderError
UnsafeOutputPathError
OverwriteConflictError
FileWriteError
DockerUnavailableError
ExternalValidationError
```

Expected Effect-managed dependencies include:

```text
FileSystem
Environment
ProcessRunner
ArtifactWriter
DiagnosticLogger
```

Pure catalog lookup and rendering functions should not be converted into services without a concrete dependency-substitution need.

### Effect v4 beta controls

At implementation time:

- pin `effect` to one exact beta version,
- do not use prerelease ranges,
- commit the pnpm lockfile,
- enforce one workspace-wide Effect version,
- upgrade through dedicated pull requests,
- do not auto-merge Effect beta upgrades,
- review migration notes before every upgrade,
- run the complete test and packaging suites,
- record material API changes in the decision log.

Imports from `effect/unstable/*` are prohibited by default.

Any exception requires:

1. a written architectural decision,
2. a bounded technical spike,
3. an isolation boundary,
4. replacement and migration notes,
5. tests that detect behavioral drift.

In particular, v0.1 must not import `effect/unstable/cli`.

## Citty and Clack Integration

The intended interaction is:

```text
Citty parses command and flags
            ↓
Clack collects optional interactive input
            ↓
Adapter constructs plain unknown input
            ↓
Effect Schema decodes StackSpec
            ↓
Effect application workflow runs
            ↓
CLI presenter maps success or typed failure
```

Clack must not be called from the domain or application core.

This protects shared-core portability:

```text
Clack ─────┐
           ├──> StackSpec ──> shared core
Web form ──┘
```

### Terminal behavior

- interactive prompts require a TTY,
- cancellation maps to a clean cancellation result,
- machine-readable stdout contains no spinners or ANSI styling,
- diagnostics go to stderr when appropriate,
- `NO_COLOR` and non-interactive environments are respected,
- stack traces are hidden for expected typed failures,
- unexpected defects remain distinguishable in verbose diagnostics.

Recommended exit-code categories (the v0.1 CLI additionally uses `1` for an
unexpected defect, while `5` remains reserved):

```text
0  success
2  invalid command or schema input
3  unsupported or incompatible stack
4  rendering or filesystem failure
5  unavailable external tool or failed external validation
130 user cancellation
```

## Shared-Core Repository Structure

```text
klyro/
├── apps/
│   ├── cli/
│   │   ├── src/
│   │   │   ├── commands/
│   │   │   ├── prompts/
│   │   │   ├── presenters/
│   │   │   └── main.ts
│   │   ├── vite.config.ts           # Only if package-specific config is needed
│   │   └── package.json
│   │
│   └── web/                          # Future; not implemented in v0.1
│
├── packages/
│   ├── core/
│   │   └── src/
│   │       ├── schema/
│   │       ├── domain/
│   │       │   ├── capability/
│   │       │   ├── binding/
│   │       │   ├── provider/
│   │       │   ├── resolver/
│   │       │   └── plan/
│   │       ├── application/
│   │       │   ├── validate.ts
│   │       │   ├── plan.ts
│   │       │   ├── generate.ts
│   │       │   └── services/
│   │       └── errors/
│   │
│   ├── catalog/
│   │   └── src/
│   │       ├── runtimes/
│   │       │   └── hermes/
│   │       ├── integrations/
│   │       │   ├── mnemosyne/
│   │       │   ├── telegram/
│   │       │   └── hermes-webui/
│   │       └── catalog.ts
│   │
│   ├── renderer-compose/
│   │   └── src/
│   │       ├── model/
│   │       ├── render/
│   │       └── validation/
│   │
│   ├── platform-node/
│   │   └── src/
│   │       ├── filesystem/
│   │       ├── environment/
│   │       └── process/
│   │
│   └── test-support/
│       └── src/
│           ├── fixtures/
│           ├── layers/
│           └── assertions/
│
├── tests/
│   ├── compatibility/
│   ├── golden/
│   ├── cli/
│   └── e2e/
│
├── vite.config.ts
├── pnpm-workspace.yaml
├── pnpm-lock.yaml
├── package.json
└── tsconfig.json
```

Package dependency direction:

```text
apps/cli
  ├── packages/core
  ├── packages/catalog
  ├── packages/renderer-compose
  └── packages/platform-node

packages/catalog ───────────> packages/core
packages/renderer-compose ──> packages/core
packages/platform-node ─────> packages/core + packages/renderer-compose

future apps/web
  ├── packages/core
  ├── packages/catalog
  └── browser-safe renderer or preview adapters
```

Constraints:

- `packages/core` must not import Node built-ins, Citty, Clack, or a web framework.
- `apps/cli` must not own resolver or compatibility rules.
- `packages/platform-node` must not own domain decisions.
- `packages/catalog` must not write files.
- package cycles are prohibited.
- `apps/web` should not be created beyond a placeholder until web work enters the roadmap.
- no `turbo.json` or Turborepo dependency should exist.

## Vite+ Monorepo Policy

### Package management

pnpm remains the package manager and workspace implementation.

The repository must contain:

- `pnpm-workspace.yaml`,
- a committed `pnpm-lock.yaml`,
- explicit `workspace:` dependencies between internal packages,
- one supported pnpm version policy.

Vite+ may mediate installation through `vp install`, but it does not replace the pnpm workspace model.

### Configuration

The root `vite.config.ts` is the primary toolchain configuration.

It should define shared defaults for:

- checking,
- linting,
- formatting,
- testing,
- task execution,
- task caching,
- package builds.

Package-local Vite+ configuration is allowed only where the package genuinely differs, such as:

- Node CLI packaging,
- browser application building,
- a package with multiple entry points,
- special externalization requirements.

Configuration should be composed from shared TypeScript modules rather than copied between packages.

### Monorepo tasks

Workspace dependency relationships must be declared through package manifests.

Vite+ Run should derive execution order from this normal package graph.

Standard repository tasks should include:

```text
check
test
build
pack
```

Expected orchestration:

```text
vp check
vp test
pnpm build
```

Task caching must be enabled only for deterministic, side-effect-free tasks with correctly defined inputs and outputs.

The golden-artifact drift check qualifies: it is a cached task with declared inputs (fixtures, catalog, renderer) and outputs (golden files), wired as a prebuild gate so stale goldens fail the build before packaging.

The following must never be cached as ordinary build tasks:

- npm publishing,
- deployment,
- destructive generation,
- operations using undeclared secrets,
- mutable external API calls.

### Package building with Vite+ Pack

Vite+ Pack, powered by tsdown, is the canonical builder for:

- `@klyro/core`,
- `@klyro/catalog`,
- `@klyro/renderer-compose`,
- `@klyro/platform-node`,
- the npm-distributed Klyro CLI.

Default package-build expectations:

```text
Module format       ESM
Type declarations   Enabled
Source maps          Enabled
Minification         Disabled for libraries unless justified
Externalization      Node and package dependencies external by default
Output directory     dist/
```

CJS output should be added only when an identified consumer requires it.

Each publishable package must define:

- explicit entry points,
- explicit package exports,
- type declaration paths,
- included files,
- engine requirements,
- publish access,
- side-effect metadata where applicable.

No independent `tsdown.config.ts` should exist. Pack configuration belongs in the relevant Vite+ configuration.

### CLI packaging

The v0.1 CLI is distributed as an npm package with a standard executable entry in `package.json`.

Vite+ Pack must:

- produce the executable JavaScript entry,
- preserve the required shebang,
- generate source maps,
- externalize appropriate dependencies,
- produce a package usable through npm, `npx`, and `pnpm dlx`.

Vite+ Pack’s standalone executable mode is deferred because it is experimental and requires a newer Node runtime. It must not become a v0.1 release dependency.

### Future web application

When the web configurator enters the roadmap:

- Vite+ Build becomes its application builder,
- the web application imports browser-safe shared packages,
- it does not import `platform-node`,
- Vite+ workspace tasks build dependencies before the web application,
- application-specific Vite configuration remains isolated to `apps/web`.

### Vite+ beta controls

At implementation time:

- pin project-local `vite-plus` to one exact version,
- do not use prerelease ranges,
- commit the pnpm lockfile,
- treat the project-local version as authoritative,
- upgrade Vite+ through dedicated pull requests,
- do not auto-merge Vite+ upgrades,
- inspect bundled Vite, Vitest, Rolldown, tsdown, and Oxc changes,
- run the complete check, test, build, pack, and CLI smoke-test suite,
- inspect package contents before publishing,
- record material configuration or output changes.

Effect and Vite+ must not normally be upgraded in the same pull request. Separating upgrades keeps regression causes attributable.

## Configuration and Serialization

- YAML is the human-authored specification format.
- structured YAML serialization must be used for generated Compose,
- string-template generation of complete Compose documents is prohibited,
- templates may be used for bounded text configuration files,
- object and artifact ordering must be canonical,
- generated files must not include timestamps unless explicitly requested,
- provider image versions must be explicit or governed by a documented policy.

## Safe Filesystem Behavior

Generation must follow:

```text
decode
→ resolve
→ plan
→ render complete in memory
→ validate output paths
→ inspect existing destination
→ obtain required confirmation
→ write safely
→ report result
```

Requirements:

- prevent path traversal outside the selected project root,
- detect conflicts before the first write,
- avoid following unsafe symlinks,
- use temporary files and atomic replacement where supported,
- never delete unrelated user files,
- leave no successful marker after a partial failure,
- provide a dry-run or preview representation.

## Security and Privacy

### Secrets

- `klyro.yaml` stores secret references, not secret values.
- `.env.example` contains placeholders only.
- `.env` is ignored by default.
- diagnostic output must redact known secret values.
- validation must not require contacting model providers.

### Subprocesses

- invoke subprocesses with argument arrays,
- do not construct shell command strings from user input,
- surface command, exit category, and safe stderr context,
- do not expose environment secrets in verbose logs.

### Network behavior

- core validation and generation work offline,
- any network operation must be explicit and documented,
- telemetry is disabled by default,
- future telemetry requires a separate product decision and opt-in policy.

### Dependency risk

- exact-pin Effect and Vite+ beta versions,
- maintain a lockfile,
- review dependency licenses,
- run dependency and supply-chain checks before releases,
- publish provenance or an SBOM when release infrastructure supports it.

## Testing Strategy

### Standard commands

The repository’s canonical verification interface is:

```text
vp check
vp test
pnpm build
```

CI and contributor documentation must use these commands unless a narrower package-scoped command is required.

### Schema tests

Cover:

- every valid v0.1 specification shape,
- missing required fields,
- unknown fields,
- invalid provider identifiers,
- malformed secret references,
- default normalization,
- version rejection,
- future migration fixtures.

### Pure domain tests

Cover:

- capability matching,
- binding precedence,
- dependency expansion,
- conflict detection,
- stable ordering,
- cycle detection,
- deployment-plan construction.

These tests should run without Effect runtime provisioning.

### Effect application tests

Use test layers or fakes for:

- filesystem,
- environment,
- process execution,
- artifact writing,
- external validators.

Use `@effect/vitest` only where it materially improves Effect workflow testing. The suite itself runs through Vite+ Test.

### Provider contract tests

Every provider must verify:

- descriptor schema validity,
- unique stable identifier,
- declared capabilities,
- configuration decoding,
- binding validity,
- required secret names,
- persistence contributions,
- expected plan fragments.

### Golden tests

For each supported reference stack:

- compare the normalized spec,
- compare `ResolvedStack`,
- compare `DeploymentPlan`,
- compare every generated artifact,
- regenerate twice and assert byte equality,
- review golden changes as product changes.

Golden-artifact drift checking runs as a cached Vite+ task with declared inputs and outputs, wired as a prebuild gate so a build fails when generated-output goldens are stale. Drift detection is therefore enforced at build time, not merely as a CI test-suite item.

### CLI integration tests

Cover:

- command routing,
- flags and positional arguments,
- interactive versus non-interactive behavior,
- cancellation,
- exit codes,
- stdout/stderr separation,
- JSON output without terminal decoration,
- mapping typed failures into user-facing diagnostics.

### Package-build tests

Every publishable package must pass:

- `vp pack`,
- declaration generation,
- export-map validation,
- package-content inspection,
- clean installation into a temporary consumer project,
- ESM import smoke tests.

The CLI package must additionally pass:

- executable invocation from its packed output,
- `--help`,
- `--version`,
- one successful non-interactive validation,
- one expected failure with the documented exit code.

### Compose validation

Every complete supported fixture must:

- parse as YAML,
- satisfy the internal Compose representation,
- pass `docker compose config` where Docker Compose is available.

### Beta-upgrade regression gate

Every Effect or Vite+ beta upgrade must pass:

- Vite+ Check,
- schema fixtures,
- pure domain tests,
- Effect workflow tests,
- provider contracts,
- golden outputs,
- CLI integration tests,
- package builds,
- package-content inspection,
- Compose validation.

A beta upgrade that changes generated output, public declarations, package contents, or diagnostics requires explicit review.

## Documentation Requirements

Before v0.1 release, documentation must include:

- installation and supported Node versions,
- Vite+ and pnpm setup,
- canonical development commands,
- command reference,
- specification reference,
- provider-support matrix,
- binding explanations,
- generated-project guide,
- secret-management guidance,
- contributor guide for providers,
- Effect usage boundaries,
- Effect and Vite+ beta-upgrade procedures,
- package publishing procedure,
- decision log,
- implementation-level ADRs live in `docs/adr/` and follow the front-matter template there,
- limitations and non-goals.

---

# 5. Risks & Roadmap

## Technical and Product Risks

| Risk                              | Impact                                           | Mitigation                                                                | Escalation trigger                                         |
| --------------------------------- | ------------------------------------------------ | ------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Effect v4 beta API churn          | Rework and unstable builds                       | Exact pinning, isolated usage, upgrade PRs, full regression gate          | Upgrades require broad domain rewrites                     |
| Vite+ beta toolchain churn        | Build, test, lint, or package changes            | Exact pinning, lockfile, isolated upgrades, inspect bundled tool versions | Upgrade simultaneously breaks several repository workflows |
| Two beta foundations              | Larger regression surface                        | Never normally upgrade Effect and Vite+ together                          | Failures cannot be attributed to one upgrade               |
| Unified-toolchain blast radius    | One Vite+ issue affects several commands         | Keep package contracts standard and configuration explicit                | A Vite+ issue blocks all development or releases           |
| Effect overuse                    | Higher contributor complexity                    | Pure-domain rule and architecture review                                  | Pure resolver functions require runtime layers             |
| Unstable Effect APIs spread       | Unexpected breaking changes                      | Import prohibition and written exceptions                                 | Multiple packages depend on the same unstable module       |
| Experimental executable packaging | Release instability or elevated Node requirement | Distribute a normal npm executable in v0.1                                | Native executable becomes required for release             |
| Incorrect task caching            | Stale or invalid outputs                         | Cache only deterministic tasks and declare inputs/outputs                 | Clean and cached builds differ                             |
| CLI/web behavior divergence       | Two products with different results              | Shared schema, resolver, plan, and fixtures                               | Interface-specific compatibility logic appears             |
| Pairwise compatibility matrix     | Catalog becomes unmaintainable                   | Capabilities plus bindings                                                | Adding one runtime requires editing most integrations      |
| Single-runtime overfitting        | Hermes-specific abstractions                     | Add a second runtime immediately after v0.1                               | Second runtime requires replacing the domain model         |
| Non-deterministic output          | Noisy diffs and unreliable automation            | Canonical ordering and golden tests                                       | Same-version repeated generation differs                   |
| Operationally incorrect Compose   | Broken deployments                               | Provider contracts, evidence, Compose validation, smoke tests             | Advertised combination cannot pass controlled validation   |
| Secret leakage                    | Credential exposure                              | References only, redaction, safe examples                                 | Any fixture or log contains a live secret                  |
| Unsafe regeneration               | User data loss                                   | Conflict detection, confirmation, atomic writes                           | Unknown files can be overwritten silently                  |
| Catalog-size scope creep          | Delayed release and weak support                 | Curated matrix and provider admission criteria                            | Provider lacks binding evidence and tests                  |
| Control-plane scope creep         | Product loses generator identity                 | Non-goals and “must remain running” rule                                  | Feature requires Klyro daemon state                        |

## Phased Roadmap

### Phase 0: Architecture and toolchain freeze

Deliverables:

- approve this PRD,
- record architectural decisions,
- choose exact Effect v4 and Vite+ versions,
- confirm minimum Node.js and pnpm versions,
- establish the Vite+ monorepo configuration,
- define the initial specification version,
- define diagnostic-code conventions,
- finalize the v0.1 compatibility matrix.

Exit criteria:

- no unresolved decision blocks package boundaries,
- Effect and Vite+ dependency policies are documented,
- Vite+ Pack can build a minimal library and CLI proof,
- the v0.1 supported combinations are finite and testable.

### Phase 1: Monorepo and canonical schema

Deliverables:

- pnpm workspace structure,
- root Vite+ configuration,
- package dependency boundaries,
- Effect Schema definitions,
- version and normalization policy,
- provider descriptors,
- capability and binding model,
- pure resolver,
- fixtures and unit tests.

Exit criteria:

- `vp check` succeeds,
- `vp test` succeeds,
- supported and unsupported fixtures resolve correctly,
- no Zod or Turborepo dependency exists.

### Phase 2: Curated Hermes catalog

Deliverables:

- Hermes runtime descriptor,
- built-in memory configuration,
- Mnemosyne binding,
- Telegram binding,
- Hermes WebUI binding,
- model configuration fields,
- provider contract tests.

Exit criteria:

- every advertised selection has an explicit tested binding,
- implicit dependencies are visible in plans,
- unsupported combinations produce stable diagnostics.

### Phase 3: Effect application shell and Node infrastructure

Deliverables:

- validate, plan, and generate workflows,
- typed application errors,
- filesystem and environment service contracts,
- Node implementations,
- safe artifact writing,
- test layers.

Exit criteria:

- workflows run against fake infrastructure,
- filesystem failures remain typed,
- rendered artifacts complete before writes begin,
- Effect remains absent from pure resolver signatures.

### Phase 4: Compose renderer

Deliverables:

- structured Compose model,
- YAML serialization,
- deterministic ordering,
- golden projects,
- Compose validation.

Exit criteria:

- all complete fixtures pass `docker compose config`,
- generation is byte-identical across repeated runs,
- no renderer contains runtime-selection logic.

### Phase 5: Citty and Clack CLI

Deliverables:

- required commands,
- interactive creation,
- non-interactive paths,
- presenters,
- exit-code mapping,
- machine-readable diagnostics,
- cancellation behavior.

Exit criteria:

- interactive and file-based inputs reach the same decoder,
- JSON output is decoration-free,
- no compatibility rule exists in the CLI package,
- non-TTY execution never waits for a prompt.

### Phase 6: Vite+ Pack and release hardening

Deliverables:

- tsdown-powered builds for all publishable packages,
- npm CLI package,
- declaration and export-map validation,
- package-content inspection,
- consumer installation tests,
- complete documentation,
- release automation.

Exit criteria:

- every publishable package builds through `vp pack`,
- no standalone executable is required,
- the packed CLI works through npm, `npx`, and `pnpm dlx`,
- Effect and Vite+ versions are exact-pinned,
- all global acceptance criteria pass.

### v0.2: Second runtime validation

Add Pi or OpenClaw before substantially expanding the Hermes integration catalog.

Primary goal:

> Prove that the specification, capability model, bindings, resolver, and deployment plan are genuinely runtime-neutral.

### Later milestones

Potential later work, subject to separate PRDs:

- web configurator built with Vite+ Build,
- additional deployment renderers,
- Coolify or Dokploy publishing,
- MCP or automation interface,
- standalone executable packaging through Vite+ Pack when stable,
- signed or remotely distributed provider catalogs.

## Architectural Decision Log

### AD-001: TypeScript remains the implementation language

**Status:** Adopted.

### AD-002: Klyro is generator-first

**Status:** Adopted.

Klyro compiles specifications into user-owned artifacts and does not become a long-running control plane.

### AD-003: Citty handles command routing

**Status:** Adopted.

### AD-004: Clack handles interactive terminal UX

**Status:** Adopted.

### AD-005: Effect v4 beta is used selectively

**Status:** Adopted with controls.

### AD-006: Effect Schema replaces Zod

**Status:** Adopted.

### AD-007: Domain logic remains mostly pure TypeScript

**Status:** Adopted.

### AD-008: Effect’s unstable CLI is not used

**Status:** Adopted.

### AD-009: Effect beta versions are exactly pinned

**Status:** Adopted.

### AD-010: Unstable Effect modules require explicit approval

**Status:** Adopted.

### AD-011: CLI and web share a core

**Status:** Adopted.

### AD-012: Docker Compose is the only v0.1 renderer

**Status:** Adopted.

### AD-013: Provider support is curated

**Status:** Adopted.

### AD-014: The second runtime follows v0.1

**Status:** Adopted.

### AD-015: Klyro uses a pnpm workspace monorepo

**Status:** Adopted.

pnpm owns package installation, the workspace model, internal package linking, and the lockfile.

### AD-016: Vite+ is the unified monorepo toolchain

**Status:** Adopted with beta controls.

Vite+ owns checking, testing, task orchestration, caching, package builds, and future web builds.

### AD-017: Vite+ Pack and tsdown build libraries and the CLI

**Status:** Adopted.

Publishable packages must build through `vp pack`. Separate tsdown configuration is not used.

### AD-018: Turborepo is not included

**Status:** Adopted.

Vite+ Run already supplies the required workspace-aware task orchestration and caching. Adding Turborepo would duplicate responsibility.

### AD-019: Standalone executable packaging is deferred

**Status:** Adopted.

The v0.1 CLI is distributed as a normal npm executable. Vite+ Pack’s experimental executable mode may be reconsidered after stabilization.

### AD-020: Effect and Vite+ upgrades are isolated

**Status:** Adopted.

The two beta foundations should not normally be upgraded in the same change.

### AD-021: Plan output is a deterministic diff/manifest model

**Status:** Adopted.

`klyro plan` performs no writes and emits a deterministic artifact manifest: for each planned artifact, its target path, an action (`create`, `overwrite`, or `skip`), and a unified diff of intended content versus current on-disk state, byte-stable across repeated runs on identical inputs. This proven path/action/before/after shape makes dry-run review, idempotency verification, and change inspection free.

### AD-022: Fail loudly on unresolved references

**Status:** Adopted.

Every StackSpec reference must resolve against the catalog; unmatched references, unknown fields, and no-op transforms are hard errors reported with stable diagnostics before any filesystem write. Silent skips, empty-result success, and swallowed transform failures are prohibited pipeline-wide. Both reference projects exhibited silent-failure modes (no-op string-replace projections, missing sources exiting zero, untyped error strings). This generalizes the existing US-03 and Global v0.1 Acceptance Criteria guarantees rather than duplicating them.

### AD-023: Golden drift gates the build

**Status:** Adopted.

Golden-artifact drift checking runs as a cached Vite+ task with declared inputs and outputs, wired as a prebuild gate following the proven prebuild-to-check-sync pattern. Stale generated-output goldens fail the build rather than surfacing only in CI test runs.

### AD-024: Toolchain versions frozen

**Status:** Adopted.

The Phase 0 toolchain freeze is recorded as: pnpm `11.15.1` (`packageManager` field), Node.js `^24.16.0` via `devEngines.runtime`, Vite+ `0.2.9` (with `vite` aliased to `@voidzero-dev/vite-plus-core@0.2.9`), Vitest `4.1.11`, TypeScript `^7.0.2`, Effect `4.0.0-rc.111`, Citty `^0.2.2`, Clack `@clack/prompts ^1.7.0` / `@clack/core ^1.4.3`, and `@types/node ^26.2.0`. All versions are centralized in the `pnpm-workspace.yaml` catalog with `catalogMode: prefer`; `vite` and `vitest` are forced to catalog resolution via overrides; the Effect prerelease is excluded from minimum-release-age gating. Upgrades to any of these versions are isolated decisions that follow AD-020.

## Global v0.1 Acceptance Criteria

### Product

- Hermes, built-in memory, Mnemosyne, Telegram, WebUI, model configuration, and Compose are represented in the support matrix.
- `create`, `validate`, `plan`, and `generate` are available.
- generated projects remain usable without Klyro.
- unsupported combinations fail before writes.

### Architecture

- Citty is limited to CLI routing.
- Clack is limited to interactive presentation.
- Effect is used at application and infrastructure boundaries.
- pure domain functions do not require Effect execution.
- no imports from `effect/unstable/cli` exist.
- no Zod dependency exists.
- the shared core is Node-, CLI-, and web-framework-independent.
- `ResolvedStack` and `DeploymentPlan` remain distinct from Compose output.

### Monorepo and toolchain

- the repository is a pnpm workspace monorepo,
- the root contains an authoritative Vite+ configuration,
- the project-local Vite+ version is exact-pinned,
- no Turborepo dependency or `turbo.json` exists,
- `vp check` passes,
- `vp test` passes,
- recursive Vite+ tasks follow package dependency order,
- every publishable package builds through Vite+ Pack,
- no independent `tsdown.config.ts` exists,
- the future web package can consume browser-safe shared packages without importing Node infrastructure.

### Schema and compatibility

- all external input is decoded from `unknown` with Effect Schema,
- the specification has an explicit version,
- provider identifiers and configuration are validated,
- every supported combination has a positive fixture,
- every documented incompatibility has a negative fixture,
- diagnostics contain stable codes and relevant context.

### Generation

- identical inputs on the same Klyro version produce identical artifacts,
- generated YAML is structurally serialized,
- complete fixtures pass `docker compose config`,
- live secrets are never generated,
- unsafe overwrites are rejected,
- failed generation cannot leave a misleadingly complete project.

### CLI and packaging

- interactive cancellation is safe,
- non-interactive execution never prompts,
- machine-readable output contains no styling,
- documented exit codes are contract-tested,
- the CLI package passes clean-install and invocation tests,
- npm, `npx`, and `pnpm dlx` execution work,
- standalone executable support is not required.

### Quality and release safety

- Effect and Vite+ are exact-pinned,
- the pnpm lockfile is committed,
- Effect and Vite+ upgrades pass independent regression gates,
- provider contracts pass,
- golden artifacts are reviewed,
- package contents and exports are inspected,
- dependency and security reviews are complete,
- known limitations are documented.

## Open Decisions That Do Not Block This PRD

The following must be resolved during the corresponding roadmap phase:

- exact minimum Node.js LTS version,
- final namespace and package names,
- final `StackSpec` field names within the approved logical model,
- whether `klyro up` enters v0.1 as a stretch feature,
- whether Pi or OpenClaw becomes the second runtime,
- whether JSON Schema export waits for stable Effect support or uses an isolated alternative.

The following decisions are no longer open:

- monorepo versus single package,
- Turborepo versus Vite+,
- package builder,
- CLI package builder,
- primary test runner,
- primary lint and formatting entry point,
- exact pnpm, Node.js, Effect v4 beta, and Vite+ beta versions (frozen in AD-024).

These are resolved as:

```text
pnpm workspace monorepo
+
Vite+ unified toolchain
+
Vite+ Run
+
Vite+ Pack / tsdown
+
Vite+ Test / Vitest
+
Vite+ Check
```
