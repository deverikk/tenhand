import { timeOfDay } from "../../core/clock";
import { createSignal } from "solid-js";
import type { PlanLimit, PlanUsage } from "../session/protocol";
import { has, windowOf, type LimitWindow } from "./windows";

export const WARN_AT = 80;

const DAY = 24 * 60 * 60 * 1000;
// A reading taken right at the reset can still show the old window; ask again a little after.
const AFTER_RESET = 5_000;

export const warns = (limit: PlanLimit, at: number) => limit.percent >= at;

const resetTime = (limit: PlanLimit) => (limit.resetsAt ? Date.parse(limit.resetsAt) : Infinity);

// When several limits are used up, the one that holds the user back longest decides when they can continue.
export function blockingLimit(usage: PlanUsage | null | undefined, now: number): PlanLimit | null {
  const used = (usage?.limits ?? []).filter((limit) => limit.percent >= 100 && resetTime(limit) > now);
  return used.sort((a, b) => resetTime(b) - resetTime(a))[0] ?? null;
}

/** Limits at or over the chosen percent, the one with least left first. */
export const nearLimits = (usage: PlanUsage | null | undefined, now: number, at: number): PlanLimit[] =>
  (usage?.limits ?? [])
    .filter((limit) => warns(limit, at) && resetTime(limit) > now)
    .sort((a, b) => b.percent - a.percent);

export const fullName = ({ label }: PlanLimit) => (label.endsWith("limit") ? label : `${label} limit`);

export function alert(usage: PlanUsage | null | undefined, now: number, at = WARN_AT): string | null {
  const blocking = blockingLimit(usage, now);
  if (blocking) return `${blocking.label} reached`;
  const [closest] = nearLimits(usage, now, at);
  return closest ? `nearly at the ${fullName(closest)}` : null;
}

export function summary(usage: PlanUsage | null | undefined, now: number): string | null {
  const top = [...(usage?.limits ?? [])].sort((a, b) => b.percent - a.percent)[0];
  if (!top) return null;
  return top.resetsAt
    ? `${top.label} ${top.percent}% · resets ${resetText(top.resetsAt, now)}`
    : `${top.label} ${top.percent}%`;
}

export function resetText(when: string | number, now: number): string {
  const at = new Date(when);
  const time = timeOfDay(at.getTime());
  if (at.toDateString() === new Date(now).toDateString()) return time;
  if (at.getTime() - now < 6 * DAY) return `${at.toLocaleDateString(undefined, { weekday: "short" })} ${time}`;
  return at.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function nextReset(usage: PlanUsage | null | undefined, now: number): number | null {
  const times = (usage?.limits ?? []).map(resetTime).filter((time) => time > now && Number.isFinite(time));
  return times.length ? Math.min(...times) : null;
}

const NAMES: Record<string, string> = {
  five_hour: "5-hour limit",
  seven_day: "Weekly limit",
  seven_day_opus: "Weekly Opus limit",
  seven_day_sonnet: "Weekly Sonnet limit",
};

export const limitName = (id: string | undefined) => NAMES[id ?? ""] ?? "Usage limit";

export interface NearLimit {
  id: string;
  percent: number;
  resetsAt: number;
}

/** Claude's own warning that a limit is close. */
export function nearLimit(info: {
  status: string;
  rateLimitType?: string;
  utilization?: number;
  resetsAt?: number;
}): NearLimit | null {
  if (info.status !== "allowed_warning" || !info.utilization || !info.resetsAt) return null;
  const percent = Math.floor(info.utilization <= 1 ? info.utilization * 100 : info.utilization);
  return { id: info.rateLimitType ?? "", percent, resetsAt: info.resetsAt * 1000 };
}

export interface LimitNotice {
  kind: "limitReached" | "limitReset";
  title: string;
  body: string;
}

// Each window is announced once, keyed so a restart while blocked doesn't repeat it, and its reset once after.
export function limitNotice(
  blocking: PlanLimit | null,
  announced: string | null,
  now: number,
): [LimitNotice | null, string | null] {
  if (!blocking)
    return announced ? [{ kind: "limitReset", title: "Limit reset", body: "You can continue" }, null] : [null, null];
  const key = `${blocking.id}@${blocking.resetsAt}`;
  if (key === announced) return [null, announced];
  const body = blocking.resetsAt ? `Resets at ${resetText(blocking.resetsAt, now)}` : "";
  return [{ kind: "limitReached", title: `${blocking.label} reached`, body }, key];
}

/** What to say about the limits that came near since the last reading. A reached one has its own notice. */
export const nearNotices = (near: PlanLimit[], announced: LimitWindow[], now: number) =>
  near
    .filter((limit) => limit.percent < 100 && !has(announced, windowOf(limit)))
    .map((limit) => ({
      title: `${fullName(limit)} at ${Math.floor(limit.percent)}%`,
      body: limit.resetsAt ? `Resets at ${resetText(limit.resetsAt, now)}` : "",
    }));

export type PlanState = ReturnType<typeof createPlanUsage>;

export interface UsageCache {
  load(): PlanUsage | null | undefined;
  save(usage: PlanUsage | null): void;
}

// undefined until the first reading arrives; null where plan limits don't apply. The last reading is shown
// from the cache at launch, so the item doesn't pop in a few seconds later.
export function createPlanUsage(read: () => Promise<unknown>, cache?: UsageCache, warnAt = () => WARN_AT) {
  const [usage, setUsage] = createSignal<PlanUsage | null | undefined>(cache?.load());
  const [now, setNow] = createSignal(Date.now());
  let timer: ReturnType<typeof setTimeout> | undefined;

  const refresh = () =>
    void read().catch((error) => console.error("[usage] could not ask for the plan's usage", error));

  function wakeAtReset(next: PlanUsage | null) {
    clearTimeout(timer);
    const at = nextReset(next, Date.now());
    if (at === null) return;
    timer = setTimeout(
      () => {
        setNow(Date.now());
        refresh();
      },
      at - Date.now() + AFTER_RESET,
    );
  }

  wakeAtReset(usage() ?? null);

  return {
    /** For another account, whose last reading is in the cache by now. */
    startOver() {
      setUsage(cache?.load());
      setNow(Date.now());
      wakeAtReset(usage() ?? null);
      refresh();
    },
    usage,
    now,
    refresh,
    set(next: PlanUsage | null) {
      cache?.save(next);
      setUsage(next);
      setNow(Date.now());
      wakeAtReset(next);
    },
    blocking: () => blockingLimit(usage(), now()),
    warnAt,
    near: () => nearLimits(usage(), now(), warnAt()),
    alert: () => alert(usage(), now(), warnAt()),
    summary: () => summary(usage(), now()),
    dispose: () => clearTimeout(timer),
  };
}
