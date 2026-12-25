import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  draftedText,
  firstChoice,
  listGroups,
  mayHoldSecrets,
  neverIncluded,
  nextChoice,
  pathsToCommit,
  placeText,
  sameFiles,
  setNeverIncluded,
  tagFor,
  tickState,
  withTicks,
  type PendingFile,
} from "./commitFiles";

const file = (path: string, more: Partial<PendingFile> = {}): PendingFile => ({
  path,
  oldPath: null,
  status: "M",
  added: 1,
  removed: 0,
  stamp: "1",
  older: false,
  ...more,
});
const none = new Set<string>();
const ticked = (choice: { ticked: ReadonlySet<string> }) => [...choice.ticked].sort();

describe("choosing files to commit", () => {
  it("spots names that may hold secrets", () => {
    const risky = [".env", "app/.env.local", "prod.env", "cert/server.PEM", "id_ed25519", ".npmrc", "credentials.json"];
    const fine = [".env.example", "id_ed25519.pub", "src/env.ts", "keyboard.ts", "secrets.ts", "environment.md"];
    expect(risky.filter((path) => !mayHoldSecrets(file(path)))).toEqual([]);
    expect(fine.filter((path) => mayHoldSecrets(file(path)))).toEqual([]);
    expect(mayHoldSecrets(file(".env", { status: "D" }))).toBe(false);
  });

  it("starts with everything ticked except secrets, older files and ones never included", () => {
    const files = [file("a.ts"), file(".env"), file("notes.md", { older: true }), file("local.json"), file("b.ts")];
    expect(ticked(firstChoice(files, new Set(["local.json"])))).toEqual(["a.ts", "b.ts"]);
    expect(ticked(firstChoice(files, none, new Set(["b.ts", ".env"])))).toEqual(["b.ts"]);
  });

  it("brings in new files unticked and keeps the ticks on files that change again", () => {
    const start = withTicks(firstChoice([file("a.ts"), file("b.ts"), file("c.ts")], none), ["c.ts"], false);
    const next = nextChoice(start, [file("a.ts", { stamp: "2" }), file("c.ts"), file("late.ts", { status: "A" })]);
    expect(ticked(next)).toEqual(["a.ts"]);
    expect([...next.marks]).toEqual([
      ["a.ts", "changed"],
      ["late.ts", "new"],
    ]);
    expect([...nextChoice(next, next.files).marks]).toEqual([...next.marks]);
  });

  it("only knows a file is older on the first look, and forgets it once the file changes", () => {
    const start = firstChoice([file("a.md", { older: true }), file("b.md", { older: true })], none);
    const next = nextChoice(start, [file("a.md"), file("b.md", { stamp: "2" })]);
    expect(next.files.map((one) => one.older)).toEqual([true, false]);
    expect(ticked(next)).toEqual([]);
  });

  it("commits both paths of a rename", () => {
    const renamed = file("new.ts", { status: "R", oldPath: "old.ts" });
    expect(pathsToCommit(firstChoice([renamed, file("a.ts")], none))).toEqual(["new.ts", "old.ts", "a.ts"]);
  });

  it("doesn't let a rename slip in a side that wasn't ticked", () => {
    const renamed = file("new.ts", { status: "R", oldPath: "old.ts" });
    const added = file("new.ts", { status: "A" });
    const deleted = file("old.ts", { status: "D" });
    const slipped = nextChoice(firstChoice([added], none), [renamed]);
    expect(ticked(slipped)).toEqual([]);
    expect(slipped.marks.get("new.ts")).toBe("new");
    expect(ticked(nextChoice(firstChoice([added, deleted], none), [renamed]))).toEqual(["new.ts"]);
    expect(ticked(nextChoice(firstChoice([renamed], none), [added, deleted]))).toEqual(["new.ts", "old.ts"]);
  });

  it("groups by folder once there are more than eight files", () => {
    const eight = Array.from({ length: 8 }, (_, n) => file(`src/f${n}.ts`));
    expect(listGroups(eight).map((group) => group.folder)).toEqual([null]);
    expect(listGroups([...eight, file("README.md")]).map((group) => [group.folder, group.paths.length])).toEqual([
      ["", 1],
      ["src", 8],
    ]);
  });

  it("describes each row", () => {
    expect(tagFor(file("a.ts"), undefined, none)).toBeNull();
    expect(tagFor(file("a.ts", { status: "D" }), undefined, none)).toBe("Deleted");
    expect(tagFor(file(".env"), undefined, none)).toBe("May hold secrets");
    expect(tagFor(file(".env"), undefined, new Set([".env"]))).toBe("Never included");
    expect(tagFor(file("a.ts"), "changed", none)).toBe("Changed just now");
    expect(placeText(file("src/a.ts"), false)).toBe("src");
    expect(placeText(file("src/b.ts", { oldPath: "src/a.ts" }), true)).toBe("from a.ts");
    expect(placeText(file("lib/a.ts", { oldPath: "src/a.ts" }), true)).toBe("from src/a.ts");
    expect(placeText(file("img/a.png", { added: null }), false)).toBe("Picture, whole file only");
    const some = { ticked: new Set(["a"]), parts: new Map() };
    expect(tickState(["a", "b"], some)).toBe("mixed");
    expect(tickState(["a"], some)).toBe("true");
    expect(tickState([], some)).toBe("false");
  });

  it("says when a draft was written for other files", () => {
    expect(sameFiles(["a", "b"], ["b", "a"])).toBe(true);
    expect(sameFiles(["a", "b"], ["a", "c"])).toBe(false);
    expect(draftedText(4, 2)).toBe("Drafted for 4 files, 2 are ticked");
    expect(draftedText(2, 1)).toBe("Drafted for 2 files, 1 is ticked");
    expect(draftedText(2, 2)).toBe("Drafted for 2 files, others are ticked");
  });
});

describe("files never included", () => {
  beforeEach(() => {
    const kept = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => kept.set(key, value),
    });
  });

  it("remembers them for each project and forgets them again", () => {
    setNeverIncluded("C:/app/.git", [".env"], true);
    expect([...neverIncluded("c:\\app\\.git")]).toEqual([".env"]);
    expect(neverIncluded("C:/other/.git").size).toBe(0);
    setNeverIncluded("C:/app/.git", [".env"], false);
    expect(neverIncluded("C:/app/.git").size).toBe(0);
  });

  it("survives a damaged list", () => {
    localStorage.setItem("tenhand.neverCommit", '{"c:/app/.git":"x"}');
    expect(neverIncluded("C:/app/.git").size).toBe(0);
    localStorage.setItem("tenhand.neverCommit", "{");
    expect(neverIncluded("C:/app/.git").size).toBe(0);
  });
});
