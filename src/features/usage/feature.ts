import { createEffect, createRoot, untrack } from "solid-js";
import { activePage, toDisposable, type ActivityBarPopupProps, type Feature } from "../../core";
import { limitNotice, type LimitNotice } from "./limits";
import { plan } from "./plan";
import { warning } from "./warning";
import { GaugeIcon, PlanUsagePanel } from "./PlanUsagePanel";
import { UsagePage } from "./UsagePage";

declare module "../../core/events" {
  interface EventMap {
    "plan.limit": LimitNotice;
  }
}

const PlanPopup = (props: ActivityBarPopupProps) => PlanUsagePanel({ ...props, plan });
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

    let returnTo: string | null = null;
    const shown = () => activePage.get() === "usage";
    const toggle = () => {
      if (shown()) return activePage.set(returnTo);
      returnTo = activePage.get();
      activePage.set("usage");
    };
    ctx.registerPage({ id: "usage", title: "Usage", component: UsagePage, hidesSidebar: true });
    ctx.registerCommand({
      id: "usage.show",
      title: "Show usage",
      description: "Your plan limits and what each project costs",
      category: "Usage",
      palette: true,
      icon: GaugeIcon,
      run: () => {
        if (!shown()) toggle();
      },
    });

    ctx.registerActivityBarItem({
      id: "usage",
      title: "Plan usage",
      icon: GaugeIcon,
      placement: "bottom",
      visible: () => plan.usage() !== undefined,
      active: shown,
      badge: plan.alert,
      hint: plan.summary,
      // Without a plan there are no limits to pop up, so it opens the page.
      get popup() {
        return plan.usage() ? PlanPopup : undefined;
      },
      run: toggle,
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
