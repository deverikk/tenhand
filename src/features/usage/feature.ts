import { createEffect, createRoot, untrack } from "solid-js";
import { toDisposable, type Feature } from "../../core";
import { limitNotice, type LimitNotice } from "./limits";
import { plan } from "./plan";
import { warning } from "./warning";
import { GaugeIcon, PlanUsagePanel } from "./PlanUsagePanel";

declare module "../../core/events" {
  interface EventMap {
    "plan.limit": LimitNotice;
  }
}

const ANNOUNCED_KEY = "tenhand.planLimitAnnounced";

export const usageFeature: Feature = {
  id: "usage",
  activate(ctx) {
    ctx.track(toDisposable(plan.dispose));
    plan.refresh();

    createRoot((dispose) => {
      ctx.track(toDisposable(dispose));
      // Runs on every reading, not only when the block changes: a reset can pass while the app is closed.
      createEffect(() => {
        if (plan.usage() === undefined) return;
        const blocking = plan.blocking();
        untrack(() => {
          const [notice, announced] = limitNotice(blocking, localStorage.getItem(ANNOUNCED_KEY), plan.now());
          if (announced) localStorage.setItem(ANNOUNCED_KEY, announced);
          else localStorage.removeItem(ANNOUNCED_KEY);
          if (notice) ctx.events.emit("plan.limit", notice);
        });
      });
    });

    ctx.registerActivityBarItem({
      id: "usage",
      title: "Plan usage",
      icon: GaugeIcon,
      placement: "bottom",
      visible: () => Boolean(plan.usage()),
      badge: plan.alert,
      hint: plan.summary,
      popup: (props) => PlanUsagePanel({ ...props, plan }),
    });

    ctx.track(
      ctx.events.on("sidecar.event", ({ payload: event }) => {
        switch (event.type) {
          case "plan.usage":
            plan.set(event.payload.usage);
            break;
          case "sidecar.ready":
          case "session.ended":
            plan.refresh();
            break;
          case "session.message":
            if (event.payload.message.type !== "rate_limit_event") break;
            warning.follow(event.payload.message.rate_limit_info);
            plan.refresh();
            break;
        }
      }),
    );
  },
};
