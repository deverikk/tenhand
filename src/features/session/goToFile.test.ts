import { describe, expect, it } from "vitest";
import { findFiles, markedPath, parseAsked, placesText, type FoundPlace } from "./goToFile";

const files = [
  "src/features/search/index.test.ts",
  "src/features/search/index.ts",
  "src/ui/inputs/SearchBox.tsx",
  "src/ui/FilePane.tsx",
  "docs/profile.md",
  "sub/",
];
const find = (typed: string, about: Partial<Parameters<typeof findFiles>[3]> = {}, all = files) =>
  findFiles(
    all,
    all.map((file) => file.toLowerCase()),
    parseAsked(typed).words,
    { marks: {}, recent: [], ...about },
  ).map(({ path }) => path);

describe("going to a file", () => {
  it("reads the words and the line", () => {
    expect(parseAsked(" Sear in ")).toEqual({ words: ["sear", "in"], line: null });
    expect(parseAsked("index.ts:42")).toEqual({ words: ["index.ts"], line: 42 });
    expect(parseAsked("index.ts:")).toEqual({ words: ["index.ts"], line: null });
    expect(parseAsked("src\\ui")).toEqual({ words: ["src/ui"], line: null });
    expect(parseAsked(":0")).toEqual({ words: [], line: null });
  });

  it("takes parts of the name and the folder in any order", () => {
    expect(find("sear in").slice(0, 3).sort()).toEqual([...files.slice(0, 3)].sort());
    expect(find("in sear")).toEqual(find("sear in"));
    expect(find("nothing here")).toEqual([]);
    expect(find("")).toEqual([]);
    expect(find("sub")).toEqual([]);
  });

  it("puts a name before a folder and a start before a middle", () => {
    expect(find("index")[0]).toBe("src/features/search/index.ts");
    expect(find("search")[0]).toBe("src/ui/inputs/SearchBox.tsx");
    expect(find("file")[0]).toBe("src/ui/FilePane.tsx");
    expect(find("pane")[0]).toBe("src/ui/FilePane.tsx");
  });

  it("puts changed and recently opened files first", () => {
    expect(find("index", { marks: { "src/features/search/index.test.ts": "M" } })[0]).toBe(files[0]);
    expect(find("file", { recent: ["docs/profile.md"] })[0]).toBe("docs/profile.md");
  });

  it("stays quick while typing in a large repository", () => {
    const many = Array.from({ length: 50_000 }, (_, i) => `src/part${i % 40}/group${i % 700}/file${i}.ts`);
    const since = performance.now();
    expect(find("file part3", {}, many)).toHaveLength(100);
    expect(performance.now() - since).toBeLessThan(1000);
  });
});

it("marks what was typed, in the folder only when the name lacks it", () => {
  expect(markedPath("src/features/search/index.ts", ["sear", "in"])).toEqual({
    name: [
      { text: "in", hit: true },
      { text: "dex.ts", hit: false },
    ],
    folder: [
      { text: "src/features/", hit: false },
      { text: "sear", hit: true },
      { text: "ch", hit: false },
    ],
  });
  expect(markedPath("a.ts", ["a"]).folder).toEqual([]);
});

it("says how a search inside files went", () => {
  const at = (path: string, line: number): FoundPlace => ({ path, line, before: "", found: "x", after: "" });
  const places = [at("a", 1), at("a", 2), at("b", 1)];
  expect(placesText([], null)).toBe("Looking…");
  expect(placesText(places, null)).toBe("3 places in 2 files so far");
  expect(placesText(places, { more: false, tooBig: 0 })).toBe("3 places in 2 files");
  expect(placesText(places.slice(0, 1), { more: false, tooBig: 2 })).toBe("1 place in 1 file · 2 big files left out");
  expect(placesText([], { more: false, tooBig: 0 })).toBe("Nothing found");
  expect(placesText(places, { more: true, tooBig: 0 })).toBe("The first 3 places. Type more to narrow it down.");
});
