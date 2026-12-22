import { expect, it } from "vitest";
import { findMatches } from "./findMatches";

it("finds text whatever its case, taking signs literally", () => {
  expect(findMatches("Error: a.b\nerror: axb", "error")).toEqual([0, 11]);
  expect(findMatches("a.b axb", "a.b")).toEqual([0]);
  expect(findMatches("anything", "")).toEqual([]);
});
