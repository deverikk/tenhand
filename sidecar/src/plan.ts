import type { Query, SDKControlGetUsageResponse } from "@anthropic-ai/claude-agent-sdk";
import { accountId } from "./account.ts";
import { idleQuery } from "./claude.ts";
import type { PlanLimit, PlanUsage } from "./protocol.ts";

type Limits = NonNullable<SDKControlGetUsageResponse["rate_limits"]>;
type Window = { utilization: number | null; resets_at: string | null };

const WINDOWS: [keyof Limits, string][] = [
  ["five_hour", "5-hour limit"],
  ["seven_day", "Weekly"],
  ["seven_day_opus", "Weekly · Opus"],
  ["seven_day_sonnet", "Weekly · Sonnet"],
];

const PLANS: Record<string, string> = { pro: "Pro", max: "Max", team: "Team", enterprise: "Enterprise" };

export function planUsage(response: SDKControlGetUsageResponse): PlanUsage | null {
  const limits = response.rate_limits;
  if (!response.rate_limits_available || !limits) return null;
  const found: PlanLimit[] = [];
  const add = (id: string, label: string, window: Window | null | undefined) => {
    if (window?.utilization == null) return;
    found.push({ id, label, percent: Math.round(window.utilization), resetsAt: window.resets_at });
  };
  for (const [id, label] of WINDOWS) add(id, label, limits[id] as Window | null | undefined);
  for (const scoped of limits.model_scoped ?? []) {
    add(`model:${scoped.display_name}`, `Weekly · ${scoped.display_name}`, scoped);
  }
  const type = response.subscription_type;
  const extra = limits.extra_usage;
  return {
    plan: type ? (PLANS[type] ?? type) : null,
    limits: found,
    ...(extra && { credits: { on: extra.is_enabled, percent: extra.utilization } }),
  };
}

const readings = new Map<string, Promise<PlanUsage | null>>();

// Limits belong to the account, so a running session of the same one can answer; otherwise an idle one does.
// The SDK marks this call experimental: if it goes away the meter shows nothing rather than failing.
export function readPlanUsage(live?: Query): Promise<PlanUsage | null> {
  const account = accountId();
  const known = readings.get(account);
  if (known) return known;
  const reader = live ?? idleQuery();
  const answer =
    typeof reader.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET === "function"
      ? reader.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true }).then(planUsage)
      : null;
  const reading = Promise.resolve(answer).finally(() => {
    readings.delete(account);
    if (!live) reader.close();
  });
  readings.set(account, reading);
  return reading;
}
