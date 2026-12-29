import { describe, expect, it } from "vitest";
import { axisLabels, changeText, daysUntil, dollarsAndCents, niceTop, spendingOver, type Spending } from "./spending";

const now = new Date(2026, 11, 29, 13).getTime();
const spent = (sessionId: string, folder: string | null, day: string, costUsd: number): Spending => ({
  sessionId,
  folder,
  day,
  costUsd,
  tokens: costUsd * 1000,
});
const keyOf = (folder: string | null) => folder?.toLowerCase() ?? "";

describe("daysUntil", () => {
  it("ends today and crosses months", () => {
    expect(daysUntil(new Date(2027, 0, 2, 0, 5).getTime(), 3)).toEqual(["2026-12-31", "2027-01-01", "2027-01-02"]);
    expect(daysUntil(now, 2, 7)).toEqual(["2026-12-21", "2026-12-22"]);
  });
});

describe("spendingOver", () => {
  const rows = [
    spent("old", "C:\\Site", "2026-12-15", 50),
    spent("a", "C:\\Site", "2026-12-20", 2),
    spent("a", "C:\\Site", "2026-12-23", 1),
    spent("a", "c:\\site", "2026-12-29", 2),
    spent("b", "C:\\Site", "2026-12-29", 1),
    spent("c", null, "2026-12-28", 6),
  ];
  const week = spendingOver(rows, 7, now, keyOf);

  it("has a bar for each day, also the quiet ones", () => {
    expect(week.days.map(({ costUsd }) => costUsd)).toEqual([1, 0, 0, 0, 0, 6, 3]);
    expect(week.total).toEqual({ costUsd: 10, tokens: 10_000 });
  });

  it("compares with as many days before", () => {
    expect(week.before.costUsd).toBe(2);
  });

  it("puts the projects that cost most first and counts each session once", () => {
    expect(week.projects).toMatchObject([
      { key: "", sessions: 1, costUsd: 6 },
      { key: "c:\\site", sessions: 2, costUsd: 4 },
    ]);
  });
});

it("compares only with a period that cost something", () => {
  expect(changeText(15, 10, 30)).toBe("50% more than the 30 days before");
  expect(changeText(5, 10, 7)).toBe("50% less than the 7 days before");
  expect(changeText(10.05, 10, 7)).toBe("About the same as the 7 days before");
  expect(changeText(5, 0, 7)).toBeNull();
});

it("rounds the top of the chart up", () => {
  expect([0, 0.03, 0.3, 1, 1.2, 37, 60].map(niceTop)).toEqual(
    [0.1, 0.1, 0.5, 1, 2, 50, 100].map((n) => expect.closeTo(n)),
  );
});

it("writes amounts with cents and thousands", () => {
  expect([0, 0.004, 5, 1234.5].map(dollarsAndCents)).toEqual(["$0.00", "<$0.01", "$5.00", "$1,234.50"]);
});

describe("axisLabels", () => {
  it("ends with today, without crowding it", () => {
    expect(axisLabels(daysUntil(now, 7))).toHaveLength(7);
    expect(axisLabels(daysUntil(now, 30)).map(({ index }) => index)).toEqual([1, 8, 15, 22, 29]);
    const early = daysUntil(new Date(2027, 0, 3).getTime(), 90);
    expect(axisLabels(early).map(({ index }) => early[index])).toEqual(["2026-11-01", "2026-12-01", "2027-01-03"]);
  });
});
