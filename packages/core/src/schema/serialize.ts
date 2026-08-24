/**
 * Canonical serialization.
 *
 * YAML is the human-authored specification format, but parsing YAML requires
 * a platform dependency. To keep `@klyro/core` environment-free, the canonical
 * machine representation defined here is JSON: decoding accepts any `unknown`
 * (a later platform-node phase will load YAML text and convert it to plain
 * JSON structures before handing them to these decoders), and encoding
 * produces the portable JSON form of each schema.
 *
 * Object ordering is canonical: keys are sorted recursively so identical
 * inputs always serialize to identical bytes (Architecture Principle 10).
 */

/** Recursively serialize a decoded value to deterministic JSON text. */
export function canonicalJsonStringify(value: unknown): string {
  return serializeValue(value);
}

function serializeValue(value: unknown): string {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    typeof value === "number"
  ) {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(serializeValue).join(",")}]`;
  }
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, member]) => member !== undefined)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
    return `{${entries.map(([key, member]) => `${JSON.stringify(key)}:${serializeValue(member)}`).join(",")}}`;
  }
  // bigint, symbol, function, undefined at top level: not part of the model.
  throw new TypeError(`Value is not representable in canonical JSON: ${typeof value}`);
}
