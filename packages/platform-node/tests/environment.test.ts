/**
 * Environment service contract tests (PRD Phase 3 deliverable: "filesystem
 * and environment service contracts"): scripted fake-layer behavior plus
 * real-layer checks that values flow only through success channels and
 * failures carry variable NAMES, never values.
 */
import { describe, expect, it } from "vite-plus/test";
import { Effect, Layer } from "effect";
import { EnvironmentLayer } from "../src/node/environment.ts";
import {
  Environment,
  EnvironmentOpError,
  type EnvironmentOps,
} from "../src/environment/service.ts";

/** Scripted fake layer: dependency substitution without touching the real env. */
function fakeEnvironment(vars: Readonly<Record<string, string>>): Layer.Layer<Environment> {
  return Layer.succeed(Environment, {
    get: (name) => Effect.succeed(name in vars ? vars[name] : undefined),
    has: (name) => Effect.succeed(name in vars),
  } satisfies EnvironmentOps);
}

const runWith = <A, E>(effect: Effect.Effect<A, E, Environment>, layer: Layer.Layer<Environment>) =>
  Effect.runPromise(Effect.provide(effect, layer));

const getValue = (env: EnvironmentOps, name: string) => env.get(name);
const hasValue = (env: EnvironmentOps, name: string) => env.has(name);

describe("Environment — fake layer", () => {
  const layer = fakeEnvironment({ KLYRO_PRESENT: "value", KLYRO_EMPTY: "" });

  it("returns the value of a present variable", async () => {
    const value = await runWith(
      Effect.gen(function* () {
        const env = yield* Effect.service(Environment);
        return yield* getValue(env, "KLYRO_PRESENT");
      }),
      layer,
    );
    expect(value).toBe("value");
  });

  it("reports undefined for a missing variable instead of failing", async () => {
    const value = await runWith(
      Effect.gen(function* () {
        const env = yield* Effect.service(Environment);
        return yield* getValue(env, "KLYRO_ABSENT");
      }),
      layer,
    );
    expect(value).toBeUndefined();
  });

  it("distinguishes an empty-string value from a missing one", async () => {
    const [empty, hasEmpty, hasAbsent] = await runWith(
      Effect.gen(function* () {
        const env = yield* Effect.service(Environment);
        return [
          yield* getValue(env, "KLYRO_EMPTY"),
          yield* hasValue(env, "KLYRO_EMPTY"),
          yield* hasValue(env, "KLYRO_ABSENT"),
        ] as const;
      }),
      layer,
    );
    expect(empty).toBe("");
    expect(hasEmpty).toBe(true);
    expect(hasAbsent).toBe(false);
  });

  it("substitutes cleanly under a workflow-shaped effect", async () => {
    // Workflows consume the key only; the same effect runs against any layer.
    const workflow = Effect.gen(function* () {
      const env = yield* Effect.service(Environment);
      return yield* getValue(env, "KLYRO_PRESENT");
    });
    expect(await runWith(workflow, layer)).toBe("value");
    expect(await runWith(workflow, fakeEnvironment({ KLYRO_PRESENT: "other" }))).toBe("other");
  });
});

// ---- real-layer behavior -------------------------------------------------

describe("Environment — Node layer", () => {
  const SET_NAME = "KLYRO_ENV_CONTRACT_SET";
  const SET_VALUE = "contract-value";

  it("returns a set variable's value through the success channel only", async () => {
    process.env[SET_NAME] = SET_VALUE;
    try {
      const value = await Effect.runPromise(
        Effect.provide(
          Effect.gen(function* () {
            const env = yield* Effect.service(Environment);
            return yield* env.get(SET_NAME);
          }),
          EnvironmentLayer,
        ),
      );
      expect(value).toBe(SET_VALUE);
    } finally {
      delete process.env[SET_NAME];
    }
  });

  it("reports an unset variable as undefined without entering the error channel", async () => {
    const value = await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const env = yield* Effect.service(Environment);
          return yield* env.get("KLYRO_ENV_CONTRACT_DEFINITELY_UNSET");
        }),
        EnvironmentLayer,
      ),
    );
    expect(value).toBeUndefined();
  });

  it("reports presence truthfully for set and unset variables", async () => {
    process.env[SET_NAME] = "";
    try {
      const [hasSet, hasUnset] = await Effect.runPromise(
        Effect.provide(
          Effect.gen(function* () {
            const env = yield* Effect.service(Environment);
            return [
              yield* env.has(SET_NAME),
              yield* env.has("KLYRO_ENV_CONTRACT_DEFINITELY_UNSET"),
            ] as const;
          }),
          EnvironmentLayer,
        ),
      );
      expect(hasSet).toBe(true);
      expect(hasUnset).toBe(false);
    } finally {
      delete process.env[SET_NAME];
    }
  });

  it("carries only the variable NAME in errors — never a value", () => {
    const failure = new EnvironmentOpError({
      op: "get",
      name: SET_NAME,
      cause: new Error("platform access failed"),
    });
    // The name is available for diagnostics; there is no value field at all,
    // and the serialized error cannot contain one.
    expect(failure.name).toBe(SET_NAME);
    expect("value" in failure).toBe(false);
    expect(JSON.stringify(failure.toJSON())).not.toContain(SET_VALUE);
  });
});
