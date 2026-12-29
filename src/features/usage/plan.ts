import { invoke } from "@tauri-apps/api/core";
import { createRoot } from "solid-js";
import type { PlanUsage } from "../session/protocol";
import { createPlanUsage, type UsageCache } from "./limits";
import { limitWarning } from "./warnAt";

const CACHE_KEY = "tenhand.planUsage";

const cache: UsageCache = {
  load() {
    const saved = localStorage.getItem(CACHE_KEY);
    if (saved === null) return undefined;
    try {
      return JSON.parse(saved) as PlanUsage | null;
    } catch {
      return undefined;
    }
  },
  save: (usage) => localStorage.setItem(CACHE_KEY, JSON.stringify(usage)),
};

export const plan = createRoot(() =>
  createPlanUsage(
    () => invoke("read_plan_usage"),
    cache,
    () => limitWarning.value().percent,
  ),
);
