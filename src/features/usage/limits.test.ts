import { createRoot } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlanLimit, PlanUsage } from "../session/protocol";
import {
  alert,
  blockingLimit,
  createPlanUsage,
  limitNotice,
  nearLimit,
  nearLimits,
  nearNotices,
  nextReset,
  resetText,
  summary,
} from "./limits";
import { windowOf } from "./windows";

const now = Date.parse("2026-12-12T13:00:00");
const at = (hours: number) => new Date(now + hours * 3_600_000).toISOString();
const limit = (id: string, percent: number, resetsAt: string | null): PlanLimit => ({
  id,
  label: id,
  percent,
  resetsAt,
});
const usage = (...limits: PlanLimit[]): PlanUsage => ({ plan: "Max", limits });

describe("blockingLimit", () => {
  it("is the used-up limit that resets last", () => {
    const hour = limit("5-hour limit", 100, at(2));
    const week = limit("Weekly", 100, at(48));
    expect(blockingLimit(usage(hour, week), now)).toBe(week);
  });

  it("ignores limits with room left and ones whose reset has passed", () => {
    expect(blockingLimit(usage(limit("5-hour limit", 99, at(2)), limit("Weekly", 100, at(-1))), now)).toBeNull();
    expect(blockingLimit(null, now)).toBeNull();
  });
});

describe("alert", () => {
  it("is quiet under 80%", () => {
    expect(alert(usage(limit("5-hour limit", 79, at(2))), now)).toBeNull();
  });

  it("names the closest limit from 80%, and a reached one before it", () => {
    expect(alert(usage(limit("5-hour limit", 86, at(2)), limit("Weekly", 92, at(48))), now)).toBe(
      "nearly at the Weekly limit",
    );
    expect(alert(usage(limit("5-hour limit", 100, at(2)), limit("Weekly", 92, at(48))), now)).toBe(
      "5-hour limit reached",
    );
  });
});

it("tells once about each limit that came near, at the chosen percent", () => {
  const hour = limit("5-hour limit", 72.6, at(2));
  const reading = usage(hour, limit("Weekly", 100, at(48)), limit("old", 90, at(-1)));
  expect(nearLimits(reading, now, 80).map(({ id }) => id)).toEqual(["Weekly"]);
  const near = nearLimits(reading, now, 70);
  expect(near.map(({ id }) => id)).toEqual(["Weekly", "5-hour limit"]);
  expect(nearNotices(near, [], now)).toEqual([
    { title: "5-hour limit at 72%", body: expect.stringMatching(/^Resets at /) },
  ]);
  expect(nearNotices(near, [windowOf(hour)], now)).toEqual([]);
});

describe("summary", () => {
  it("names the fullest limit and when it resets", () => {
    const time = new Date(at(2)).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
    expect(summary(usage(limit("Weekly", 27, at(48)), limit("5-hour limit", 58, at(2))), now)).toBe(
      `5-hour limit 58% · resets ${time}`,
    );
    expect(summary(usage(limit("Weekly", 27, null)), now)).toBe("Weekly 27%");
    expect(summary(usage(), now)).toBeNull();
  });
});

describe("resetText", () => {
  it("gives the time today, the weekday within the week, and the date after that", () => {
    const time = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
    expect(resetText(at(2), now)).toBe(time(at(2)));
    const weekday = new Date(at(48)).toLocaleDateString(undefined, { weekday: "short" });
    expect(resetText(at(48), now)).toBe(`${weekday} ${time(at(48))}`);
    expect(resetText(at(24 * 9), now)).toBe(
      new Date(at(24 * 9)).toLocaleDateString(undefined, { month: "short", day: "numeric" }),
    );
  });
});

describe("nextReset", () => {
  it("is the soonest reset still ahead", () => {
    expect(nextReset(usage(limit("a", 10, at(-1)), limit("b", 10, at(48)), limit("c", 10, at(2))), now)).toBe(
      Date.parse(at(2)),
    );
    expect(nextReset(usage(limit("a", 10, null)), now)).toBeNull();
  });
});

it("warns about a limit only when Claude does", () => {
  const info = { status: "allowed_warning", rateLimitType: "five_hour", utilization: 0.829, resetsAt: 1000 };
  expect(nearLimit(info)).toEqual({ id: "five_hour", percent: 82, resetsAt: 1_000_000 });
  expect(nearLimit({ ...info, status: "allowed" })).toBeNull();
});

describe("limitNotice", () => {
  const hour = limit("5-hour limit", 100, at(2));

  it("announces a reached limit once, then its reset once", () => {
    const [reached, key] = limitNotice(hour, null, now);
    expect(reached).toMatchObject({ kind: "limitReached", title: "5-hour limit reached" });
    expect(reached?.body).toMatch(/^Resets at /);
    expect(limitNotice(hour, key, now)).toEqual([null, key]);
    expect(limitNotice(null, key, now)).toEqual([
      { kind: "limitReset", title: "Limit reset", body: "You can continue" },
      null,
    ]);
    expect(limitNotice(null, null, now)).toEqual([null, null]);
  });

  it("announces the next window of the same limit again", () => {
    const [, key] = limitNotice(hour, null, now);
    expect(limitNotice(limit("5-hour limit", 100, at(7)), key, now)[0]?.kind).toBe("limitReached");
  });
});

describe("createPlanUsage", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
  });
  afterEach(() => vi.useRealTimers());

  it("starts from the last reading and saves each new one", () => {
    const saved: (PlanUsage | null)[] = [];
    const cached = usage(limit("5-hour limit", 58, at(2)));
    createRoot((dispose) => {
      const plan = createPlanUsage(async () => {}, { load: () => cached, save: (next) => void saved.push(next) });
      expect(plan.usage()).toBe(cached);
      plan.set(null);
      expect(saved).toEqual([null]);
      plan.dispose();
      dispose();
    });
  });

  it("asks again once the soonest window resets, which lifts the block", () => {
    const read = vi.fn(async () => {});
    createRoot((dispose) => {
      const plan = createPlanUsage(read);
      plan.set(usage(limit("5-hour limit", 100, at(2))));
      expect(plan.blocking()?.id).toBe("5-hour limit");
      vi.advanceTimersByTime(2 * 3_600_000 + 5_000);
      expect(read).toHaveBeenCalledOnce();
      expect(plan.blocking()).toBeNull();
      plan.dispose();
      dispose();
    });
  });
});
