import { describe, expect, it } from "vitest";
import { covers, fewer, goingOnText, holdsNow, more, ordinal, parseQueueSettings, savedStart, waitText } from "./line";

const NOW = Date.parse("2026-01-05T15:00:00");
const LATER = NOW + 60 * 60_000;
const usage = (...limits: [id: string, percent: number, resetsAt: number | null][]) => ({
  plan: "Max",
  limits: limits.map(([id, percent, at]) => ({
    id,
    label: id,
    percent,
    resetsAt: at === null ? null : new Date(at).toISOString(),
  })),
});
const wait = (limit: string, until: number) => ({ kind: "limit" as const, limit, until, ended: true });

describe("holdsNow", () => {
  it("holds only for limits that are used up and haven't reset", () => {
    const plan = usage(["five_hour", 100, LATER], ["seven_day", 99, LATER], ["seven_day_opus", 100, NOW - 1]);
    expect(holdsNow(plan, [], NOW)).toEqual([{ id: "five_hour", name: "5-hour limit", family: null, until: LATER }]);
    expect(holdsNow(plan, [], LATER)).toEqual([]);
    expect(holdsNow(undefined, [], NOW)).toEqual([]);
  });

  it("counts a limit a session was turned down by, before the plan's own numbers show it", () => {
    expect(holdsNow(null, [wait("five_hour", LATER), wait("five_hour", LATER)], NOW)).toHaveLength(1);
  });

  it("puts the longest first, and one without a time before all", () => {
    const plan = usage(["five_hour", 100, LATER], ["seven_day", 100, LATER + 1], ["model:Fable", 100, null]);
    expect(holdsNow(plan, [], NOW).map(({ name }) => name)).toEqual([
      "Weekly Fable limit",
      "Weekly limit",
      "5-hour limit",
    ]);
  });
});

describe("covers", () => {
  it("lets cards on another model go on", () => {
    const [opus] = holdsNow(usage(["seven_day_opus", 100, LATER]), [], NOW);
    expect(covers(opus, "claude-opus-4-8")).toBe(true);
    expect(covers(opus, "sonnet")).toBe(false);
    const [all] = holdsNow(usage(["five_hour", 100, LATER]), [], NOW);
    expect(covers(all, "sonnet")).toBe(true);
  });
});

describe("queue settings", () => {
  it("start at three and survive damage", () => {
    expect(parseQueueSettings(null)).toEqual({ atOnce: 3, starting: true });
    expect(parseQueueSettings("{")).toEqual({ atOnce: 3, starting: true });
    expect(parseQueueSettings('{"atOnce":0}').atOnce).toBe(3);
    expect(parseQueueSettings('{"atOnce":null,"starting":false}')).toEqual({ atOnce: null, starting: false });
  });

  it("go from one to ten, then no limit", () => {
    expect([fewer(1), fewer(4), fewer(null)]).toEqual([1, 3, 10]);
    expect([more(1), more(10), more(null)]).toEqual([2, null, null]);
  });
});

describe("what a card in line says", () => {
  it("says why it waits and until when", () => {
    const [hold] = holdsNow(usage(["five_hour", 100, LATER]), [], NOW);
    expect(waitText(0, null, true, NOW)).toBe("Starts when an agent is free");
    expect(waitText(1, null, true, NOW)).toBe("Starts after that");
    expect(waitText(0, hold, true, NOW)).toMatch(/^Not before /);
    expect(waitText(0, hold, false, NOW)).toBe("Paused by you");
  });

  it("names its place", () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22].map(ordinal)).toEqual([
      "1st",
      "2nd",
      "3rd",
      "4th",
      "11th",
      "12th",
      "13th",
      "21st",
      "22nd",
    ]);
  });

  it("tells what goes on after a reset", () => {
    expect(goingOnText(2, 1)).toBe("2 cards carry on, 1 more starts when an agent is free");
    expect(goingOnText(1, 0)).toBe("1 card carries on");
    expect(goingOnText(0, 2)).toBe("2 cards start when an agent is free");
  });

  it("starts with the defaults when no choice was kept", () => {
    expect(savedStart({ startChoice: null })).toEqual({});
    expect(savedStart({ startChoice: '{"blocker":"Auth"}' })).toEqual({ blocker: "Auth" });
  });
});
