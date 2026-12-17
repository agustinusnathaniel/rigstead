import { describe, expect, it } from "vite-plus/test";
import { readValues, removeValue, setValue } from "#env-file.ts";

const entry = { name: "KEY", description: "A key", value: { kind: "ask" } } as const;

describe(".env", () => {
  it.each(["plain", "with space", "a$b", "it's", 'say "hi"', "a=b#c", ""])(
    "reads back %j",
    (value) => {
      expect(readValues(setValue("", entry, value)).get("KEY")).toBe(value);
    },
  );

  it.each([
    ["export KEY=value", "value"],
    ["KEY = value", "value"],
    ["KEY=value # note", "value"],
    ["KEY=a#b", "a#b"],
    ["KEY='a # b' # note", "a # b"],
    ['KEY="say \\"hi\\""', 'say "hi"'],
    ["KEY=first\nKEY=second", "second"],
    ["KEY=value\r", "value"],
    ["export KEY='a b' # note\r\nKEY=second\r", "second"],
  ])("reads %j like Docker Compose", (text, value) => {
    expect(readValues(text).get("KEY")).toBe(value);
    expect(removeValue(`MINE=1\n${text}\n`, "KEY")).toBe("MINE=1\n");
    expect(setValue(text, entry, "new")).toBe("KEY=new");
  });

  it("keeps the user's own lines", () => {
    const before = "# mine\nMINE=1\n\n# A key\nKEY=old\n\nOTHER=2\n";
    expect(setValue(before, entry, "new")).toBe(before.replace("old", "new"));
    expect(removeValue(before, "KEY")).toBe("# mine\nMINE=1\n\nOTHER=2\n");
  });
});
