import { createRoot, createSignal } from "solid-js";
import { fullName, limitName, nearLimit } from "./limits";
import { plan } from "./plan";
import { has, savedWindows, windowOf, type LimitWindow } from "./windows";

export interface ShownWarning {
  name: string;
  percent: number;
  resetsAt: number;
  window: LimitWindow;
}

export const warning = createRoot(() => {
  const saved = savedWindows("tenhand.limitWarningsDismissed");
  const [told, setTold] = createSignal<ShownWarning | null>(null);
  const [dismissed, setDismissed] = createSignal(saved.load());
  return {
    shown(): ShownWarning | null {
      const near = plan.near().map((limit) => ({
        name: fullName(limit),
        percent: Math.floor(limit.percent),
        resetsAt: windowOf(limit).resetsAt,
        window: windowOf(limit),
      }));
      // Without a reading of the plan, Claude's own warning is all there is.
      const claude = plan.usage() ? null : told();
      const all = claude && claude.resetsAt > plan.now() ? [claude] : near;
      return all.find(({ window }) => !has(dismissed(), window)) ?? null;
    },
    follow(info: Parameters<typeof nearLimit>[0]) {
      const near = nearLimit(info);
      setTold(near && { ...near, name: limitName(near.id), window: near });
    },
    dismiss: ({ window }: ShownWarning) => setDismissed(saved.add([window], Date.now())),
  };
});
