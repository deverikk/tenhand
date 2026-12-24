import { describe, expect, it } from "vitest";
import {
  binaryLabel,
  comparedText,
  diffHold,
  fileTip,
  groupByFolder,
  isGenerated,
  matchesFilter,
  parseReviewSettings,
  setViewed,
  totals,
  viewedFiles,
  type ChangedFile,
} from "./review";

const file = (path: string, more: Partial<ChangedFile> = {}): ChangedFile => ({
  path,
  oldPath: null,
  status: "M",
  added: 1,
  removed: 0,
  similarity: null,
  ...more,
});

describe("review", () => {
  it("groups files by folder, folders and names in order", () => {
    const groups = groupByFolder([file("src/b/z.ts"), file("README.md"), file("src/b/a.ts"), file("src/a/x.ts")]);
    expect(groups.map((group) => [group.folder, group.files.map((f) => f.path)])).toEqual([
      ["", ["README.md"]],
      ["src/a", ["src/a/x.ts"]],
      ["src/b", ["src/b/a.ts", "src/b/z.ts"]],
    ]);
  });

  it("spots lock files and other generated files", () => {
    expect(isGenerated(file("package-lock.json"))).toBe(true);
    expect(isGenerated(file("src-tauri/Cargo.lock"))).toBe(true);
    expect(isGenerated(file("dist/app.min.js"))).toBe(true);
    expect(isGenerated(file("src/lock.ts"))).toBe(false);
  });

  it("adds up lines and skips binary files", () => {
    expect(totals([file("a", { added: 3, removed: 2 }), file("b.png", { added: null, removed: null })])).toEqual({
      added: 3,
      removed: 2,
    });
    expect(binaryLabel(file("logo.png"))).toBe("image");
    expect(binaryLabel(file("app.exe"))).toBe("binary");
  });

  it("says what happened to a file", () => {
    expect(fileTip(file("src/a.ts", { status: "A" }))).toBe("src/a.ts\nAdded");
    expect(fileTip(file("src/New.tsx", { status: "R", oldPath: "src/Old.tsx", similarity: 92 }))).toBe(
      "src/New.tsx\nRenamed from src/Old.tsx · 92% same",
    );
  });

  it("names what the changes are compared to", () => {
    expect(comparedText({ base: "main", commit: "1", branch: "feat/x", files: [] })).toBe("compared to main");
    expect(comparedText({ base: null, commit: "1", branch: "main", files: [] })).toBe("compared to the last commit");
  });

  it("filters by every word in the path", () => {
    expect(matchesFilter(file("src/features/search/index.ts"), "search idx")).toBe(false);
    expect(matchesFilter(file("src/features/search/index.ts"), "Search index")).toBe(true);
    expect(matchesFilter(file("a.ts"), "  ")).toBe(true);
  });

  it("drops a viewed mark when the file changes again", () => {
    const a = file("a.ts");
    const b = file("b.ts");
    setViewed("wt", a, true);
    setViewed("wt", b, true);
    expect(viewedFiles("wt", [a, b]).size).toBe(2);
    expect(viewedFiles("wt", [{ ...a, added: 5 }, b]).size).toBe(1);
    setViewed("wt", b, false);
    expect(viewedFiles("wt", [b]).size).toBe(0);
    expect(viewedFiles("other", [a]).size).toBe(0);
  });

  it("holds back huge changes and changes that only touch whitespace", () => {
    const text = (before: string | null, after: string | null) => ({ before, after, binary: false, tooBig: false });
    expect(diffHold(file("schema.sql", { added: 900, removed: 700 }), text("a", "b"))).toEqual({
      kind: "large",
      lines: 1600,
    });
    expect(diffHold(file("App.tsx"), text("a(b, c)\n", "a(b,\n  c)\n"))).toEqual({ kind: "whitespace" });
    expect(diffHold(file("App.tsx"), text("a(b)\n", "a(c)\n"))).toBeNull();
    expect(diffHold(file("new.ts", { status: "A" }), text(null, "  \n"))).toBeNull();
  });

  it("remembers the diff layout and falls back to split", () => {
    expect(parseReviewSettings('{"layout":"unified","pictures":"overlay"}')).toEqual({
      layout: "unified",
      pictures: "overlay",
    });
    expect(parseReviewSettings('{"layout":"sideways"}')).toEqual({ layout: "split", pictures: "side" });
    expect(parseReviewSettings("not json")).toEqual({ layout: "split", pictures: "side" });
    expect(parseReviewSettings(null)).toEqual({ layout: "split", pictures: "side" });
  });
});
