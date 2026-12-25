import { describe, expect, it } from "vitest";
import { addressIn, githubItemIn, linkName, withLinks } from "./links";

describe("links on a card", () => {
  it("takes an address only when it is all there is", () => {
    expect(addressIn(" https://docs.example.com/tax ")).toBe("https://docs.example.com/tax");
    expect(addressIn("see https://docs.example.com")).toBeNull();
    expect(addressIn("src/app.ts:4")).toBeNull();
    expect(addressIn("https://")).toBeNull();
  });

  it("knows issues and pull requests on GitHub", () => {
    expect(githubItemIn("https://github.com/a/b.c/pull/112/files")).toEqual({
      repo: "a/b.c",
      kind: "pull",
      number: 112,
    });
    expect(githubItemIn("https://github.com/a/b/issues/57#issuecomment-1")?.kind).toBe("issue");
    expect(githubItemIn("https://github.com/a/b/issues")).toBeNull();
    expect(githubItemIn("https://github.com.evil.dev/a/b/issues/1")).toBeNull();
  });

  it("goes by its address without a title", () => {
    expect(linkName({ url: "https://www.example.com/tax/", title: "" })).toBe("example.com/tax");
  });

  it("puts links under the task", () => {
    const links = [
      { url: "https://a.dev", title: "A", about: "" },
      { url: "https://b.dev", title: "", about: "" },
    ];
    expect(withLinks("Do it", links)).toBe("Do it\n\nLinks:\n- A: https://a.dev\n- https://b.dev");
    expect(withLinks("Do it", [])).toBe("Do it");
  });
});
