# Specification reference

`klyro.yaml` is Klyro’s portable source document. It records user intent and
provider references; it does not record resolved container topology or live
secret values. `validate`, `plan`, and `generate` all decode the same document.

## Document envelope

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

Required top-level fields are `apiVersion`, `kind`, `metadata.name`, and
`spec`. The current API version is `klyro.dev/v1alpha1`; the document kind is
`AgentStack`.

## Supported fields

| Field                               | Meaning                                   | v0.1 values                                   |
| ----------------------------------- | ----------------------------------------- | --------------------------------------------- |
| `spec.runtime.provider`             | Agent runtime                             | `hermes`                                      |
| `spec.memory.provider`              | Memory implementation                     | `builtin`/omitted, `mnemosyne`                |
| `spec.interfaces[].provider`        | Chat or web interface                     | `telegram`, `hermes-webui`                    |
| `spec.model.provider`               | Model configuration provider              | `openrouter`                                  |
| `spec.model.model`                  | Provider-specific model identifier        | Any non-empty model name                      |
| `spec.model.credential.environment` | Environment variable holding a credential | A variable name, such as `OPENROUTER_API_KEY` |
| `spec.deployment.renderer`          | Output renderer                           | `compose`                                     |

Unknown fields and unknown provider references fail validation with a stable
diagnostic before generation writes anything. A model section can be omitted
when no external model configuration is desired.

## Secrets and source ownership

Credentials are represented by environment-variable names only:

```yaml
credential:
  environment: OPENROUTER_API_KEY
```

Never put the value of `OPENROUTER_API_KEY`, a Telegram token, dashboard
password, API key, or session secret in `klyro.yaml`. Generated `.env.example`
files contain names and blank placeholders; the generated `.env` is ignored.

`create` writes a canonical serialization of its decoded selections. When
`generate` reads a source file, it preserves that validated source text in the
output, including comments and line endings, so the copied `klyro.yaml` remains
the source a user reviewed.

## Command path

```bash
klyro validate klyro.yaml
klyro plan klyro.yaml --out ./my-agent
klyro generate klyro.yaml --out ./my-agent
```

`plan` is read-only and reports the complete artifact manifest. `generate`
requires an explicit overwrite policy for conflicts; see the [root workflow
guide](../README.md#safe-regeneration) and the generated project’s
`README.md` for source ownership details.
