#!/usr/bin/env node
// Executable shim for the klyro bin entry. Node >= 24 executes TypeScript
// sources directly (native type stripping), so the shim only needs to import
// the real CLI entry point.
import "../src/main.ts";
