/** Reads and changes `.env` the way Docker Compose reads it, keeping the user's other lines. */
import { renderEnvironmentLine, type EnvironmentEntry } from "@rigstead/core/generate";

// The optional \r is for files saved with Windows line endings.
const assignment = /^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=(.*)\r?$/;
const singleQuoted = /^'((?:\\'|[^'])*)'/;
const doubleQuoted = /^"((?:\\.|[^"\\])*)"/;

const nameIn = (line: string): string | undefined => assignment.exec(line)?.[1];

// Docker Compose expands `$` in unquoted values, so anything unusual is single-quoted.
const quote = (value: string): string =>
  /^[\w.,:/@+=-]*$/.test(value) ? value : `'${value.replaceAll("'", "\\'")}'`;

function unquote(written: string): string {
  const text = written.trim();
  const single = singleQuoted.exec(text)?.[1];
  if (single !== undefined) return single.replaceAll("\\'", "'");
  const double = doubleQuoted.exec(text)?.[1];
  if (double !== undefined) return double.replaceAll(/\\(["\\$])/g, "$1");
  return written.replace(/\s#.*$/, "").trim();
}

/** When a name appears twice the last one counts, as in Docker Compose. */
export function readValues(text: string): Map<string, string> {
  const values = new Map<string, string>();
  for (const line of text.split("\n")) {
    const match = assignment.exec(line);
    if (match?.[1] !== undefined) values.set(match[1], unquote(match[2] ?? ""));
  }
  return values;
}

export function setValue(text: string, entry: EnvironmentEntry, value: string): string {
  const lines = text.split("\n");
  const first = lines.findIndex((line) => nameIn(line) === entry.name);
  if (first !== -1) {
    lines[first] = `${entry.name}=${quote(value)}`;
    return lines.filter((line, index) => index <= first || nameIn(line) !== entry.name).join("\n");
  }
  const block = renderEnvironmentLine(entry, quote(value));
  return text.trim() === "" ? block : `${text.trimEnd()}\n\n${block}`;
}

export function removeValue(text: string, name: string): string {
  const lines = text.split("\n");
  const kept = lines.filter((line, index) => {
    const next = lines[index + 1];
    const describesIt = line.startsWith("# ") && next !== undefined && nameIn(next) === name;
    return nameIn(line) !== name && !describesIt;
  });
  if (kept.length === lines.length) return text;
  return `${kept
    .join("\n")
    .replaceAll(/\n{3,}/g, "\n\n")
    .trim()}\n`;
}
