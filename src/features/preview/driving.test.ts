import { expect, it } from "vitest";
import { driving } from "./driving";

it("follows each session by itself", () => {
  driving.start("a", "Clicking Save");
  driving.start("b", "Reading the page");
  driving.stop("a");
  expect([driving.of("a"), driving.of("b")]).toEqual([null, "Reading the page"]);
  expect(driving.uses("a")).toBe(true);
  driving.turnEnded("a");
  expect([driving.uses("a"), driving.uses("b")]).toEqual([false, true]);
});
