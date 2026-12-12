import { describe, expect, it } from "vitest";
import { keyLabel, parseQuery, rank, score } from "./match";

describe("parseQuery", () => {
  it("reads the scope prefixes", () => {
    expect(parseQuery("> zoom")).toEqual({ scope: "commands", text: "zoom" });
    expect(parseQuery("#toast")).toEqual({ scope: "sessions", text: "toast" });
    expect(parseQuery("  theme ")).toEqual({ scope: "all", text: "theme" });
  });
});

describe("score", () => {
  it("needs every word to appear", () => {
    expect(score("zoom out", "Zoom out")).toBeGreaterThan(0);
    expect(score("zoom left", "Zoom out")).toBe(0);
  });

  it("matches the extra text too", () => {
    expect(score("appearance", "Change theme", "Appearance")).toBeGreaterThan(0);
  });

  it("matches everything when the query is empty", () => {
    expect(score("", "Anything")).toBe(1);
  });
});

describe("rank", () => {
  const titles = ["Reset zoom", "Open settings", "Zoom in", "Switch project"];
  const ranked = (query: string) => rank(titles, query, (title) => [title]);

  it("puts label prefixes and word starts first", () => {
    expect(ranked("zoom")).toEqual(["Zoom in", "Reset zoom"]);
    expect(ranked("pro")).toEqual(["Switch project"]);
  });

  it("keeps the given order for equal scores", () => {
    expect(ranked("")).toEqual(titles);
  });
});

describe("keyLabel", () => {
  it("spaces out the keys", () => {
    expect(keyLabel("Ctrl+,")).toBe("Ctrl ,");
    expect(keyLabel("Ctrl+-")).toBe("Ctrl -");
    expect(keyLabel("Ctrl+=")).toBe("Ctrl =");
  });
});
