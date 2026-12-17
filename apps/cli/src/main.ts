#!/usr/bin/env node
import { setDefaultAutoSelectFamilyAttemptTimeout } from "node:net";

// Citty picks its colours while loading, so this has to run before it is imported.
if (process.stdout.isTTY !== true && process.env.FORCE_COLOR === undefined) {
  process.env.NO_COLOR = "1";
}
// Node gives each address 250 ms by default, which fails on slow connections.
setDefaultAutoSelectFamilyAttemptTimeout(5000);
await import("#cli.ts");
