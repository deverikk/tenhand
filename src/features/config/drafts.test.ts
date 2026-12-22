import { beforeEach, expect, it, vi } from "vitest";

const stored = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (key: string) => stored.get(key) ?? null,
  setItem: (key: string, value: string) => void stored.set(key, value),
});
const { drafts, parseDrafts } = await import("./drafts");

beforeEach(() => Object.keys(drafts.all()).forEach(drafts.drop));

it("remembers where an edit began while the file changes underneath", () => {
  drafts.write("a", "mine", "old");
  drafts.write("a", "mine too", "theirs");
  expect(drafts.get("a")).toEqual({ text: "mine too", before: "old" });
  drafts.rebase("a", "theirs");
  expect(drafts.get("a")).toEqual({ text: "mine too", before: "theirs" });
});

it("is gone once the text is back to what it was", () => {
  drafts.write("a", "new", "old");
  drafts.write("a", "old", "old");
  expect(drafts.get("a")).toBeUndefined();
});

it("survives a restart, and storage that was damaged", () => {
  drafts.write("a", "new", null);
  expect(parseDrafts([...stored.values()][0])).toEqual({ a: { text: "new", before: null } });
  expect(parseDrafts('{"a":{"text":1},"b":{"text":"x","before":null}}')).toEqual({ b: { text: "x", before: null } });
  expect(parseDrafts("{")).toEqual({});
});
