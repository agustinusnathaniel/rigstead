/**
 * Terminal channels (PRD "Terminal behavior"): stdout carries data/results
 * only; stderr carries errors, diagnostics, and guidance. Both writers add
 * exactly one newline per call and never emit ANSI styling — piped and
 * `NO_COLOR` environments receive identical bytes. Descriptor writes are
 * synchronous so a short-lived CLI cannot exit before Node flushes an
 * asynchronous pipe (notably under the supported Node 24 runtime).
 */
import { writeSync } from "node:fs";

export interface Ui {
  /** Data / results -> stdout. */
  out(line: string): void;
  /** Errors / diagnostics / guidance -> stderr. */
  err(line: string): void;
}

export const nodeUi: Ui = {
  out: (line) => writeSync(process.stdout.fd, `${line}\n`),
  err: (line) => writeSync(process.stderr.fd, `${line}\n`),
};
