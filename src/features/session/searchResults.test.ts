import { describe, expect, it } from "vitest";
import { foundText, markMatches, markPattern, searchResults, webResults } from "./searchResults";

describe("searchResults", () => {
  it("groups matched lines by file", () => {
    const output = "src\\a.ts:3:const x = 1;\nsrc\\a.ts:9:x: y\nC:\\other\\b.ts:12:x";
    const found = searchResults("Grep", { pattern: "x", output_mode: "content" }, output)!;
    expect(found.files).toEqual([
      {
        path: "src\\a.ts",
        hits: [
          { line: 3, text: "const x = 1;", match: true },
          { line: 9, text: "x: y", match: true },
        ],
      },
      { path: "C:\\other\\b.ts", hits: [{ line: 12, text: "x", match: true }] },
    ]);
    expect(foundText(found)).toBe("3 in 2 files");
  });

  it("tells the lines around a match from the match", () => {
    const output = "my-app/a-1.ts-4-before\nmy-app/a-1.ts:5:hit\n--\nmy-app/a-1.ts-9-after";
    const found = searchResults("Grep", { pattern: "hit", output_mode: "content" }, output)!;
    expect(found.files[0].hits.map(({ line, match }) => [line, match])).toEqual([
      [4, false],
      [5, true],
      [9, false],
    ]);
    expect(foundText(found)).toBe("1 in 1 file");
  });

  it("puts bare lines under the one file searched", () => {
    const input = { pattern: "x", path: "src/a.ts", output_mode: "content" };
    const found = searchResults("Grep", input, "7:x\n8-next")!;
    expect(found.files).toEqual([
      {
        path: "src/a.ts",
        hits: [
          { line: 7, text: "x", match: true },
          { line: 8, text: "next", match: false },
        ],
      },
    ]);
  });

  it("lists files and counts", () => {
    expect(foundText(searchResults("Glob", { pattern: "*.ts" }, "a.ts\nb.ts")!)).toBe("2 files");
    expect(foundText(searchResults("Grep", { pattern: "x" }, "Found 1 file\nsrc\\a.ts")!)).toBe("1 file");
    const counted = searchResults(
      "Grep",
      { pattern: "x", output_mode: "count" },
      "a.ts:3\nC:\\b.ts:4\n\nFound 7 total occurrences across 2 files.",
    )!;
    expect(counted.files.map((file) => [file.path, file.count])).toEqual([
      ["a.ts", 3],
      ["C:\\b.ts", 4],
    ]);
    expect(foundText(counted)).toBe("7 in 2 files");
  });

  it("says when nothing was found and when there may be more", () => {
    expect(foundText(searchResults("Grep", { pattern: "x" }, "No files found")!)).toBe("Nothing found");
    const cut = "a.ts\n(Results are truncated. Consider using a more specific path or pattern.)";
    expect(foundText(searchResults("Glob", { pattern: "*" }, cut)!)).toBe("1+ files");
  });

  it("leaves output it doesn't know to be shown as text", () => {
    expect(searchResults("Grep", { pattern: "x", output_mode: "content" }, "something else")).toBeNull();
  });
});

describe("marking matches", () => {
  const marked = (line: string, input: Record<string, unknown>) =>
    markMatches(line, markPattern(input))
      .filter((part) => part.hit)
      .map((part) => part.text);

  it("marks what the pattern matched", () => {
    expect(marked("  const invoice = Invoice(1)", { pattern: "invoice" })).toEqual(["invoice"]);
    expect(marked("invoice Invoice", { pattern: "invoice", "-i": true })).toEqual(["invoice", "Invoice"]);
    expect(marked("fn a() fn b()", { pattern: "fn \\w+" })).toEqual(["fn a", "fn b"]);
  });

  it("marks nothing for a pattern that could hang or isn't one here", () => {
    expect(markPattern({ pattern: "(a+)+$" })).toBeNull();
    expect(markPattern({ pattern: "(a|aa)*b" })).toBeNull();
    expect(markPattern({ pattern: "(?P<n>x)" })).toBeNull();
    expect(markMatches("text", null)).toEqual([{ text: "text", hit: false }]);
  });

  it("cuts very long lines", () => {
    expect(markMatches("y".repeat(5000), null)[0].text).toHaveLength(301);
  });
});

describe("webResults", () => {
  it("reads the links with their site", () => {
    const output =
      'Web search results for query: "vat"\n\nLinks: [{"title":"VAT","url":"https://www.tax.example/a"},{"title":"","url":"https://b.example/"}]\n\nSummary';
    expect(webResults(output)).toEqual([
      { title: "VAT", url: "https://www.tax.example/a", site: "tax.example" },
      { title: "b.example", url: "https://b.example/", site: "b.example" },
    ]);
  });

  it("keeps only web addresses, and gives up on other output", () => {
    expect(webResults('Links: [{"title":"x","url":"javascript:alert(1)"}]')).toEqual([]);
    expect(webResults("Links: [broken]")).toEqual([]);
    expect(webResults("plain text")).toBeNull();
  });
});
