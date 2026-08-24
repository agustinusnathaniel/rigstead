#!/usr/bin/env node
/**
 * `klyro` executable edge. Deliberately tiny: non-interactive environments
 * must receive unstyled output, and Citty decides coloring at module-load
 * time from the environment — so the guard below runs BEFORE any module that
 * transitively imports Citty. Everything else lives in `cli.ts`.
 */
if (
  process.stdout.isTTY !== true &&
  process.env.NO_COLOR !== "1" &&
  process.env.FORCE_COLOR === undefined
) {
  process.env.NO_COLOR = "1";
}
await import("./cli.ts");
