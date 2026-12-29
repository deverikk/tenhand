import { describe, expect, it } from "vitest";
import { ROW_HEIGHT, scrollFor, windowOf } from "./tableScroll";

describe("windowOf", () => {
  it("draws what is in view and a little around it", () => {
    expect(windowOf(142, 0, 300)).toEqual({ height: 4260, first: 0, last: 20, top: 0, seen: [1, 10] });
    expect(windowOf(142, 1500, 300)).toMatchObject({ first: 40, last: 70, top: 1200, seen: [51, 60] });
    expect(windowOf(0, 0, 300)).toMatchObject({ height: 0, first: 0, last: 0, seen: [0, 0] });
  });

  it("reaches the last of more rows than an element can be tall", () => {
    const rows = 5_000_000;
    const { height } = windowOf(rows, 0, 600);
    expect(height).toBeLessThan(rows * ROW_HEIGHT);
    const end = windowOf(rows, height - 600, 600);
    expect(end.last).toBe(rows);
    expect(end.seen[1]).toBe(rows);
    const middle = windowOf(rows, height / 2, 600);
    expect(middle.top + (middle.seen[0] - 1 - middle.first) * ROW_HEIGHT).toBeCloseTo(height / 2, -2);
  });
});

describe("scrollFor", () => {
  it("moves only when the row is out of view", () => {
    expect(scrollFor(100, 3, 0, 300)).toBeNull();
    expect(scrollFor(100, 10, 0, 300)).toBe(30);
    expect(scrollFor(100, 1, 300, 300)).toBe(30);
    const rows = 5_000_000;
    const to = scrollFor(rows, rows - 1, 0, 600)!;
    expect(windowOf(rows, to, 600).seen[1]).toBe(rows);
  });
});
