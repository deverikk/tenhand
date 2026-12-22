import MarkdownIt from "markdown-it";
import { describe, expect, it } from "vitest";
import { fileRefs, likelyTarget, parseFileRef } from "./fileRefs";
import { githubChips } from "./linkChips";

const md = new MarkdownIt({ html: false, linkify: true }).use(githubChips).use(fileRefs);
const found = (text: string) =>
  [
    ...md
      .render(text, { files: true })
      .matchAll(/data-path="([^"]*)"(?: data-line="(\d+)")?(?: data-end="(\d+)")?>(.*?)<\/span>/g),
  ].map((match) => match.slice(1, 4).filter(Boolean).join("|"));

describe("parseFileRef", () => {
  it("reads the line forms a reply uses", () => {
    const at = (text: string) => {
      const ref = parseFileRef(text);
      return ref && [ref.path, ref.line, ref.endLine];
    };
    expect(at("src/app.ts:42")).toEqual(["src/app.ts", 42, null]);
    expect(at("src/app.ts:42:7")).toEqual(["src/app.ts", 42, null]);
    expect(at("src/app.ts:42-58")).toEqual(["src/app.ts", 42, 58]);
    expect(at("src/app.ts#L42")).toEqual(["src/app.ts", 42, null]);
    expect(at("src/app.ts#L42-L58")).toEqual(["src/app.ts", 42, 58]);
    expect(at(".\\src\\app.ts")).toEqual([".\\src\\app.ts", null, null]);
    expect(at("C:\\Users\\me\\.gitconfig:3")).toEqual(["C:\\Users\\me\\.gitconfig", 3, null]);
    expect(at("src/format/")).toEqual(["src/format/", null, null]);
  });

  it("refuses network paths and things that aren't paths", () => {
    for (const text of [
      "\\\\server\\share\\a.ts",
      "//server/a.ts",
      "https://a.b/c.ts",
      "main",
      "1.2.3",
      "a|b.ts",
      "/",
    ]) {
      expect(parseFileRef(text), text).toBeNull();
    }
  });
});

describe("fileRefs", () => {
  it("marks paths in text, code spans and links", () => {
    expect(found("Fixed src/app.ts:42, and (lib/b.ts). See `src/c.ts:7`.")).toEqual([
      "src/app.ts|42",
      "lib/b.ts",
      "src/c.ts|7",
    ]);
    expect(found("[the app](src/app.ts) and [b](C:/x/my%20file.ts#L3)")).toEqual(["src/app.ts", "C:/x/my file.ts|3"]);
    expect(found("[a](.\\src\\app.ts:4)")).toEqual([".\\src\\app.ts|4"]);
    expect(found("**src/app.ts:1**")).toEqual(["src/app.ts|1"]);
  });

  it("finds whole paths whose ending is also a web domain", () => {
    expect(found("In src/main.rs:12 and README.md, also app.py:42.")).toEqual([
      "src/main.rs|12",
      "README.md",
      "app.py|42",
    ]);
  });

  it("leaves web links, words with a slash, code blocks and other views alone", () => {
    expect(
      found("https://example.com/a.ts and <https://a.dev/b.md> [x](https://a.dev/c.ts) and/or me@site.com"),
    ).toEqual([]);
    expect(found("```\nsrc/app.ts:42\n```")).toEqual([]);
    expect(md.render("src/app.ts", {})).not.toContain("file-ref");
  });

  it("escapes what it marks", () => {
    expect(md.render("`a&'b.ts`", { files: true })).toContain('data-path="a&amp;&#39;b.ts"');
  });
});

describe("likelyTarget", () => {
  const two = [{ path: "C:\\p\\src\\index.ts" }, { path: "C:\\p\\tests\\index.ts" }];
  it("settles on the one file the session used", () => {
    expect(likelyTarget([two[0]], [])).toBe(two[0]);
    expect(likelyTarget(two, ["c:/p/tests/index.ts"])).toBe(two[1]);
    expect(likelyTarget(two, [])).toBeNull();
    expect(
      likelyTarget(
        two,
        two.map((file) => file.path),
      ),
    ).toBeNull();
  });
});
