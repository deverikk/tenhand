import { invoke } from "@tauri-apps/api/core";
import { createEffect, createRoot, createSignal, on } from "solid-js";
import { MAIN } from "../accounts/accounts";
import { claudeAccounts } from "../accounts/store";
import type { PlanUsage } from "../session/protocol";
import { blockingLimit, createPlanUsage } from "./limits";
import { limitWarning } from "./warnAt";

const CACHE_KEY = "tenhand.planUsage";
const TICK = 30_000;

export const accountKey = (key: string, account = claudeAccounts.inUse()) =>
  account === MAIN ? key : `${key}.${account}`;

function load(account?: string) {
  const saved = localStorage.getItem(accountKey(CACHE_KEY, account));
  if (saved === null) return undefined;
  try {
    return JSON.parse(saved) as PlanUsage | null;
  } catch {
    return undefined;
  }
}

const save = (usage: PlanUsage | null, account?: string) =>
  localStorage.setItem(accountKey(CACHE_KEY, account), JSON.stringify(usage));

/** The plan of the account in use. */
export const plan = createRoot(() => {
  const current = createPlanUsage(
    () => invoke("read_plan_usage"),
    { load, save },
    () => limitWarning.value().percent,
  );
  createEffect(on(claudeAccounts.inUse, current.startOver, { defer: true }));
  return current;
});

const others = createRoot(() => {
  const [readings, setReadings] = createSignal<Record<string, PlanUsage | null>>({});
  const [now, setNow] = createSignal(Date.now());
  setInterval(() => setNow(Date.now()), TICK);
  return { readings, setReadings, now };
});

export const usageOf = (account: string) => {
  if (account === claudeAccounts.inUse()) return plan.usage();
  return account in others.readings() ? others.readings()[account] : load(account);
};

export const usageNow = () => Math.max(plan.now(), others.now());

export const blockingOf = (account: string) =>
  account === claudeAccounts.inUse() ? plan.blocking() : blockingLimit(usageOf(account), usageNow());

export const readUsage = (account: string) =>
  void invoke("read_plan_usage", { account }).catch((error) =>
    console.error("[usage] could not ask for an account's usage", error),
  );

export function takeUsage(account: string, usage: PlanUsage | null) {
  others.setReadings((all) => ({ ...all, [account]: usage }));
  if (account === claudeAccounts.inUse()) plan.set(usage);
  else save(usage, account);
}
