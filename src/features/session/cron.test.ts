import { describe, expect, it } from "vitest";
import { nextTime, repeat } from "./cron";

const at = (text: string) => new Date(text).getTime();
const next = (cron: string, after: string) => {
  const time = nextTime(cron, at(after));
  return time === null ? null : new Date(time).toString();
};
const local = (text: string) => new Date(text).toString();

describe("nextTime", () => {
  it("finds the next minute, hour and day", () => {
    expect(next("*/5 * * * *", "2026-03-02T10:02:30")).toBe(local("2026-03-02T10:05:00"));
    expect(next("*/5 * * * *", "2026-03-02T10:05:00")).toBe(local("2026-03-02T10:10:00"));
    expect(next("30 14 * * *", "2026-03-02T15:00:00")).toBe(local("2026-03-03T14:30:00"));
    expect(next("0 9 * * 1-5", "2026-03-06T10:00:00")).toBe(local("2026-03-09T09:00:00"));
    expect(next("7 0,12 1 1 *", "2026-03-02T10:00:00")).toBe(local("2027-01-01T00:07:00"));
  });

  it("takes Sunday as 0 and as 7", () => {
    expect(next("0 8 * * 7", "2026-03-02T10:00:00")).toBe(next("0 8 * * 0", "2026-03-02T10:00:00"));
  });

  it("takes either day when both are given", () => {
    expect(next("0 8 15 * 1", "2026-03-10T10:00:00")).toBe(local("2026-03-15T08:00:00"));
    expect(next("0 8 15 * 1", "2026-03-15T10:00:00")).toBe(local("2026-03-16T08:00:00"));
  });

  it("gives up on what can't be read or never comes", () => {
    for (const cron of ["", "* * * *", "61 * * * *", "*/0 * * * *", "5-1 * * * *", "a * * * *", "0 0 31 2 *"]) {
      expect(next(cron, "2026-03-02T10:00:00")).toBeNull();
    }
  });
});

describe("repeat", () => {
  it("stays as late as the last run was", () => {
    const last = at("2026-03-02T10:01:20");
    expect(repeat("*/5 * * * *", last, last)).toBe(at("2026-03-02T10:06:20"));
  });

  it("skips what was missed", () => {
    expect(repeat("*/5 * * * *", at("2026-03-02T10:00:00"), at("2026-03-02T18:03:00"))).toBe(at("2026-03-02T18:05:00"));
  });
});
