import { invoke } from "@tauri-apps/api/core";
import { createRoot } from "solid-js";
import { createPlanUsage } from "./limits";

export const plan = createRoot(() => createPlanUsage(() => invoke("read_plan_usage")));
