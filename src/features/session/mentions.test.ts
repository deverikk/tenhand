import { describe, expect, it } from "vitest";
import {
  aboutItem,
  browse,
  foldersOf,
  matchedPart,
  matchItems,
  matchPaths,
  mentionRanges,
  mentionWord,
  pathMention,
  sessionName,
  type GithubItem,
} from "./mentions";

const FILES = [
  "README.md",
  "src/format/invoiceNumber.ts",
  "src/invoices/List.tsx",
  "src/invoices/totals/sum.ts",
  "a b/c.txt",
];
const FOLDERS = foldersOf(FILES);

describe("mentionWord", () => {
  it("starts at an @ after a space, a bracket or nothing", () => {
    expect(mentionWord("Look at @inv", 12)).toEqual({ start: 8, end: 12, typed: "inv" });
    expect(mentionWord("(@", 2)).toEqual({ start: 1, end: 2, typed: "" });
    expect(mentionWord("me@example.com", 14)).toBeNull();
    expect(mentionWord("@inv ", 5)).toBeNull();
  });
  it("covers the rest of the word the caret is in", () => {
    expect(mentionWord("@invoice now", 4)).toEqual({ start: 0, end: 8, typed: "inv" });
  });
  it("keeps spaces inside quotes", () => {
    expect(mentionWord('@"a b/c" x', 6)).toEqual({ start: 0, end: 8, typed: "a b/" });
  });
});

describe("paths", () => {
  it("finds the folders of files", () => {
    expect(FOLDERS).toEqual(["a b/", "src/", "src/format/", "src/invoices/", "src/invoices/totals/"]);
  });
  it("puts names that begin with it first", () => {
    expect(matchPaths(FILES, "INV", 9)).toEqual([
      "src/format/invoiceNumber.ts",
      "src/invoices/List.tsx",
      "src/invoices/totals/sum.ts",
    ]);
    expect(matchPaths(FOLDERS, "inv", 1)).toEqual(["src/invoices/"]);
  });
  it("looks inside a folder", () => {
    expect(browse(FILES, FOLDERS, "src/invoices/")).toEqual({
      folder: "src/invoices/",
      paths: ["src/invoices/List.tsx", "src/invoices/totals/"],
      filtered: false,
    });
    expect(browse(FILES, FOLDERS, "SRC/invoices/li")?.paths).toEqual(["src/invoices/List.tsx"]);
    expect(browse(FILES, FOLDERS, "nowhere/")).toBeNull();
    expect(browse(FILES, FOLDERS, "src")).toBeNull();
  });
  it("quotes a path with a space", () => {
    expect(pathMention("src/a.ts")).toBe("@src/a.ts");
    expect(pathMention("a b/c.txt")).toBe('@"a b/c.txt"');
    expect(pathMention("a b/", true)).toBe('@"a b/');
  });
});

describe("mentionRanges", () => {
  const known = (path: string) => FILES.includes(path) || FOLDERS.includes(path);
  const marked = (text: string, names: string[] = []) =>
    mentionRanges(text, known, names).map(({ start, end }) => text.slice(start, end));

  it("marks files and folders that exist", () => {
    expect(marked('Fix @README.md, @src/ and @"a b/c.txt" but not @nope or x@README.md')).toEqual([
      "@README.md",
      "@src/",
      '@"a b/c.txt"',
    ]);
  });
  it("marks what goes along with the message", () => {
    expect(marked("Like @PDF export in #10, not #108", ["PDF export", "#10 Totals"])).toEqual(["@PDF export", "#10"]);
    expect(marked("Like @PDF export")).toEqual([]);
  });
});

describe("GitHub", () => {
  const item = (number: number, title: string): GithubItem => ({ kind: "pull", number, title, state: "Open" });
  const items = [item(108, "Invoice numbers"), item(10, "Totals"), item(1080, "Later")];
  it("goes by number or title", () => {
    expect(matchItems(items, "10", 9).map(({ number }) => number)).toEqual([10, 108, 1080]);
    expect(matchItems(items, "inv", 9).map(({ number }) => number)).toEqual([108]);
  });
  it("says what Claude should know", () => {
    expect(aboutItem(items[0], "Pads them.")).toBe("Pull request #108: Invoice numbers\nState: Open\n\nPads them.");
    expect(aboutItem(items[0], " ")).toContain("no description");
  });
});

it("shortens a long title", () => {
  expect(sessionName(" Fix\n it ")).toBe("Fix it");
  expect(sessionName("a".repeat(80))).toHaveLength(60);
});

it("shows the part that matched", () => {
  expect(matchedPart("MyInvoice", "inv")).toEqual(["My", "Inv", "oice"]);
  expect(matchedPart("x", "")).toEqual(["x", "", ""]);
});
