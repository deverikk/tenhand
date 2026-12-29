import { describe, expect, it } from "vitest";
import { inlineCss, localFile } from "./singleFile";

describe("localFile", () => {
  it("knows a file next to the page from anything else", () => {
    expect(localFile("chart.js")).toBe("chart.js");
    expect(localFile("./my%20logo.png?v=2#a")).toBe("my logo.png");
    for (const other of [
      "https://example.com/a.js",
      "//example.com/a.js",
      "/a.js",
      "../a.js",
      "sub/a.js",
      "..%2Fa.js",
      "data:text/css,",
      "#top",
      "",
      "%",
    ])
      expect(localFile(other), other).toBeNull();
  });
});

describe("inlineCss", () => {
  it("puts in the files it finds and leaves the rest", async () => {
    const load = async (name: string) => (name === "gone.png" ? null : `data:${name}`);
    const css = `@import "a.css"; @import url(b.css) screen; .x { background: url('c.png'), url( "gone.png" ); }`;
    expect(await inlineCss(css, load)).toBe(
      `@import url("data:a.css"); @import url("data:b.css") screen; .x { background: url("data:c.png"), url( "gone.png" ); }`,
    );
  });
});
