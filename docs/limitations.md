# Limitations and non-goals

These limits define the v0.1 product boundary, not promises for future
versions.

## Supported scope

- Hermes is the supported runtime.
- Hermes built-in memory and Mnemosyne are the supported memory choices.
- Telegram and the Hermes WebUI are the supported interfaces.
- OpenRouter is the supported model-configuration example.
- Docker Compose is the supported renderer and execution format.

Adding another runtime, interface, memory system, or renderer requires a
catalog/profile contract, compatibility fixtures, generated-output review, and
documentation update.

## Operational limits

- `validate`, `plan`, and `generate` do not call model providers, require a
  Klyro account, or require Docker to be running. The first start of a stack
  selecting Mnemosyne can download its pinned packages and therefore needs
  outbound access.
- Klyro does not manage live secrets or a secret vault. It emits environment
  variable names; operators supply values through their normal secret workflow.
- The generated project is standard Compose, not a Klyro daemon, hosted control
  plane, Kubernetes operator, or cloud deployment API.
- There is no `klyro up` command or web configurator in v0.1.
- Provider support is curated and versioned. Klyro does not probe arbitrary
  upstream APIs during basic validation and cannot guarantee compatibility for
  unlisted provider versions.

## File and regeneration limits

Generation never deletes unrelated files. Managed artifacts carry a Klyro
marker and can be refreshed with `--overwrite-owned`; the canonical
`klyro.yaml` source is intentionally user-owned. A differing source artifact
must be replaced with an explicit `--force` policy. Exact byte matches are
skipped, and failed planning or rendering happens before writes.
