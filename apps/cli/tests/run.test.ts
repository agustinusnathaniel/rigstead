/**
 * `runAppEffect` edge contract: genuine AppError-shaped rejections are
 * captured into the Failure channel; anything else is a defect that must
 * propagate UNWRAPPED so main's unexpected-error handler sets exit code 1
 * (regression: internal defects used to be recast as AppError, mapped
 * through `exitCodeFor`, and silently exit 0).
 */
import { describe, expect, it } from "vite-plus/test";
import { Effect } from "effect";
import { ConfigReadError } from "@klyro/platform-node/app/errors";
import { runAppEffect } from "../src/app/run.ts";

describe("runAppEffect — failure-channel containment", () => {
  it("captures a genuine AppError-shaped rejection into the Failure channel", async () => {
    const typed = new ConfigReadError({ path: "klyro.yaml", cause: new Error("enoent") });
    const outcome = await runAppEffect(Effect.fail(typed));
    expect(outcome._tag).toBe("Failed");
    if (outcome._tag !== "Failed") return;
    expect(outcome.error).toBe(typed);
    expect(outcome.error.code).toBe("KL-CFG-001");
  });

  it("propagates a non-AppError rejection unwrapped so defects escape to exit 1", async () => {
    const defect = new TypeError("boom: internal defect");
    // Simulates a stage whose error channel carries something outside the
    // stable taxonomy; cast confined to this injection seam.
    const defectiveStage = Effect.fail(defect) as unknown as Parameters<typeof runAppEffect>[0];

    const caught: unknown = await runAppEffect(defectiveStage).then(
      () => {
        throw new Error("expected runAppEffect to reject");
      },
      (cause: unknown) => cause,
    );

    // Rethrow identity: the exact defect escapes, unwrapped.
    expect(caught).toBe(defect);
    expect(caught).toBeInstanceOf(TypeError);
    // ...and the escaped value is NOT shaped like an AppError (string _tag +
    // string code), i.e. it cannot be mistaken for a typed failure.
    const shape = caught as { _tag?: unknown; code?: unknown };
    expect(shape._tag).toBeUndefined();
    expect(shape.code).toBeUndefined();
  });
});
