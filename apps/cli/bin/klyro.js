#!/usr/bin/env node
// Development launcher: runs the CLI straight from TypeScript sources via
// Node's native type stripping (Node >= 24). The SHIPPED executable is the
// packed `dist/main.js` (see the `bin` field); this shim exists only so the
// unbuilt workspace stays runnable during development.
import "../src/main.ts";
