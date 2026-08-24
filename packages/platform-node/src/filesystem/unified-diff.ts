/**
 * Deterministic unified diff for the AD-021 plan manifest (PRD `klyro plan`:
 * "a unified diff of intended content versus current on-disk state, byte-
 * stable across repeated runs on identical inputs").
 *
 * Pure text transformation: no filesystem access, no clock, no randomness.
 * The algorithm is a classic longest-common-subsequence over whole lines —
 * small configuration files keep the O(lines²) table trivially cheap — and
 * produces the canonical GNU-style hunk format with three context lines and
 * `\ No newline at end of file` markers. Hunks always carry explicit line
 * counts (`@@ -1,3 +1,4 @@`); the display-only contract favors an invariant,
 * byte-stable shape over GNU's count-elision shorthand.
 */

/** One physical line of a text file plus its trailing-newline knowledge. */
interface DiffLine {
  readonly text: string;
  /** True when this is the final line of its side AND lacks a newline. */
  readonly missingNewline: boolean;
}

const CONTEXT_LINES = 3;

function splitLines(content: string): Array<DiffLine> {
  if (content.length === 0) return [];
  const raw = content.split("\n");
  const last = raw[raw.length - 1];
  const endsWithoutNewline = last !== "";
  if (!endsWithoutNewline) raw.pop();
  return raw.map((text, index) => ({
    text,
    missingNewline: endsWithoutNewline && index === raw.length - 1,
  }));
}

type EditKind = "same" | "remove" | "add";

interface EditStep {
  readonly kind: EditKind;
  readonly line: DiffLine;
}

/**
 * Longest-common-subsequence backtrace producing a stable edit script:
 * within equal-cost choices the backtrace prefers removals then additions
 * before diagonal moves, so identical inputs always yield identical scripts.
 * Line identity includes the trailing-newline bit (GNU semantics): content
 * differing only in its final newline still renders as a change.
 */
const sameLine = (left: DiffLine, right: DiffLine): boolean =>
  left.text === right.text && left.missingNewline === right.missingNewline;

function editScript(current: Array<DiffLine>, intended: Array<DiffLine>): Array<EditStep> {
  const rows = current.length;
  const columns = intended.length;
  // lcs[i][j] = LCS length of current[i..] vs intended[j..].
  const lcs: Array<Array<number>> = Array.from({ length: rows + 1 }, () =>
    Array.from<number>({ length: columns + 1 }).fill(0),
  );
  for (let i = rows - 1; i >= 0; i -= 1) {
    for (let j = columns - 1; j >= 0; j -= 1) {
      lcs[i][j] = sameLine(current[i], intended[j])
        ? lcs[i + 1][j + 1] + 1
        : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }

  const steps: Array<EditStep> = [];
  let i = 0;
  let j = 0;
  while (i < rows && j < columns) {
    if (sameLine(current[i], intended[j])) {
      steps.push({ kind: "same", line: current[i] });
      i += 1;
      j += 1;
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) {
      steps.push({ kind: "remove", line: current[i] });
      i += 1;
    } else {
      steps.push({ kind: "add", line: intended[j] });
      j += 1;
    }
  }
  while (i < rows) {
    steps.push({ kind: "remove", line: current[i] });
    i += 1;
  }
  while (j < columns) {
    steps.push({ kind: "add", line: intended[j] });
    j += 1;
  }
  return steps;
}

/** A contiguous region of the edit script that contains at least one change. */
interface HunkRegion {
  readonly start: number;
  readonly end: number;
}

function changedRegions(steps: Array<EditStep>): Array<HunkRegion> {
  const regions: Array<HunkRegion> = [];
  let open: number | undefined;
  for (const [index, step] of steps.entries()) {
    if (step.kind !== "same") {
      if (open === undefined) open = index;
    } else if (open !== undefined) {
      regions.push({ start: open, end: index });
      open = undefined;
    }
  }
  if (open !== undefined) regions.push({ start: open, end: steps.length });
  return regions;
}

/**
 * Expand every changed region with context and merge overlapping expansions
 * into hunk windows (GNU behavior: hunks whose context ranges touch become
 * one hunk). Windows are sorted and pairwise disjoint.
 */
function hunkWindows(
  steps: Array<EditStep>,
): Array<{ readonly from: number; readonly to: number }> {
  const windows: Array<{ from: number; to: number }> = [];
  for (const region of changedRegions(steps)) {
    const from = Math.max(0, region.start - CONTEXT_LINES);
    const to = Math.min(steps.length, region.end + CONTEXT_LINES);
    const previous = windows[windows.length - 1];
    if (previous !== undefined && from <= previous.to) {
      previous.to = Math.max(previous.to, to);
    } else {
      windows.push({ from, to });
    }
  }
  return windows;
}

/**
 * Render one hunk: header plus prefixed body lines, with context expansion
 * clamped to script boundaries and `\ No newline at end of file` markers
 * after any line that lacks a trailing newline on its own side.
 */
function renderHunk(
  steps: Array<EditStep>,
  region: {
    readonly from: number;
    readonly to: number;
    readonly currentCount: number;
    readonly intendedCount: number;
  },
  currentLabel: string,
  intendedLabel: string,
): string {
  const lines: Array<string> = [`@@ -${currentLabel} +${intendedLabel} @@`];
  for (let index = region.from; index < region.to; index += 1) {
    const step = steps[index];
    const prefix = step.kind === "same" ? " " : step.kind === "remove" ? "-" : "+";
    lines.push(`${prefix}${step.line.text}`);
    if (step.line.missingNewline) lines.push("\\ No newline at end of file");
  }
  return `${lines.join("\n")}\n`;
}

/**
 * Unified-diff range label. Zero-length ranges use the number of preceding
 * lines (0-based), per the convention for pure insertions and deletions;
 * non-empty ranges are 1-based with an explicit count.
 */
const rangeLabel = (start: number, count: number): string =>
  `${count === 0 ? Math.max(0, start - 1) : start},${count}`;

/**
 * Build a complete unified diff between `currentContent` (on-disk state) and
 * `intendedContent` (planned bytes) for `relativePath`. Empty when the two
 * texts are byte-identical.
 */
export function unifiedDiff(
  relativePath: string,
  currentContent: string,
  intendedContent: string,
): string {
  const current = splitLines(currentContent);
  const intended = splitLines(intendedContent);
  if (
    current.length === intended.length &&
    current.every(
      (line, index) =>
        line.text === intended[index].text &&
        line.missingNewline === intended[index].missingNewline,
    )
  ) {
    return "";
  }

  const steps = editScript(current, intended);
  const windows = hunkWindows(steps);
  const hunks: Array<string> = [];
  // Single pass over the edit script tracking true file positions: `same`
  // advances both sides, `remove` only the current side, `add` only the
  // intended side. Hunk starts therefore account for earlier hunks' edits.
  let currentLine = 1;
  let intendedLine = 1;
  let windowIndex = 0;
  let active:
    | {
        readonly from: number;
        readonly to: number;
        currentCount: number;
        intendedCount: number;
        currentStart: number;
        intendedStart: number;
      }
    | undefined;
  const flushActive = (): void => {
    if (active === undefined) return;
    hunks.push(
      renderHunk(
        steps,
        active,
        rangeLabel(active.currentStart, active.currentCount),
        rangeLabel(active.intendedStart, active.intendedCount),
      ),
    );
    active = undefined;
    windowIndex += 1;
  };
  for (const [index, step] of steps.entries()) {
    if (
      active === undefined &&
      windowIndex < windows.length &&
      index === windows[windowIndex].from
    ) {
      active = {
        from: windows[windowIndex].from,
        to: windows[windowIndex].to,
        currentCount: 0,
        intendedCount: 0,
        currentStart: currentLine,
        intendedStart: intendedLine,
      };
    }
    if (active !== undefined && index >= active.to) {
      flushActive();
    } else if (active !== undefined) {
      if (step.kind !== "add") active.currentCount += 1;
      if (step.kind !== "remove") active.intendedCount += 1;
    }
    if (step.kind === "same") {
      currentLine += 1;
      intendedLine += 1;
    } else if (step.kind === "remove") {
      currentLine += 1;
    } else {
      intendedLine += 1;
    }
  }
  flushActive();

  return [`--- a/${relativePath}\n`, `+++ b/${relativePath}\n`, ...hunks].join("");
}
