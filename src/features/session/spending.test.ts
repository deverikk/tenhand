import { describe, expect, it } from "vitest";
import {
  costNote,
  hasOptions,
  limitProblem,
  nearly,
  NO_OPTIONS,
  parseAmount,
  parseSpendingSettings,
  raisedLimit,
  reached,
} from "./spending";

describe("parseAmount", () => {
  it("reads dollars however they are typed", () => {
    for (const [text, usd] of [
      ["5", 5],
      ["$ 5.00", 5],
      ["2,50", 2.5],
      [" .5 ", 0.5],
      ["1.239", 1.24],
    ] as const) {
      expect(parseAmount(text)).toBe(usd);
    }
  });

  it("refuses what isn't an amount to spend", () => {
    for (const text of ["", "0", "-3", "five", "1.2.3", "0.001", "."]) expect(parseAmount(text)).toBeNull();
  });
});

describe("a spending limit", () => {
  it("must be more than what was spent", () => {
    expect(limitProblem(5, 1.84)).toBeNull();
    expect(limitProblem(1.84, 1.84)).toContain("already used $1.84");
    expect(limitProblem(null, 0)).toContain("Type an amount");
  });

  it("is nearly used up from 80% until it is reached", () => {
    expect(nearly(5, 3.99)).toBe(false);
    expect(nearly(5, 4)).toBe(true);
    expect(nearly(5, 5)).toBe(false);
    expect(reached(5, 5)).toBe(true);
    expect(reached(null, 500)).toBe(false);
  });

  it("is raised to a round amount that leaves room", () => {
    expect(raisedLimit(5, 5.02)).toBe(10);
    expect(raisedLimit(2, 9)).toBe(20);
    expect(raisedLimit(3, 3)).toBe(5);
    expect(raisedLimit(1000, 1010)).toBe(2100);
  });
});

it("tells what the cost means on a plan", () => {
  expect(costNote(undefined, true)).toBeNull();
  expect(costNote("Max", false)).toContain("on a Max plan, so nothing is charged");
  expect(costNote("Max", true)).toContain("charged to your usage credits");
});

it("only keeps options that were chosen", () => {
  expect(hasOptions(NO_OPTIONS)).toBe(false);
  expect(hasOptions({ ...NO_OPTIONS, limit: 5 })).toBe(true);
});

it("reads the limit for new sessions, and none from damaged settings", () => {
  expect(parseSpendingSettings('{"newLimit":5}')).toEqual({ newLimit: 5 });
  for (const raw of [null, "{", '{"newLimit":-1}', '{"newLimit":"5"}']) {
    expect(parseSpendingSettings(raw)).toEqual({ newLimit: null });
  }
});
