/**
 * Terminal channels (PRD "Terminal behavior"): stdout carries data/results
 * only; stderr carries errors, diagnostics, and guidance. Both writers add
 * exactly one newline per call and never emit ANSI styling — piped and
 * `NO_COLOR` environments receive identical bytes.
 */
export interface Ui {
  /** Data / results -> stdout. */
  out(line: string): void;
  /** Errors / diagnostics / guidance -> stderr. */
  err(line: string): void;
}

export const nodeUi: Ui = {
  out: (line) => process.stdout.write(`${line}\n`),
  err: (line) => process.stderr.write(`${line}\n`),
};
