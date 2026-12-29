import { createEffect, createRoot, on, untrack } from "solid-js";
import { activePage, toDisposable, type ActivityBarPopupProps, type Feature } from "../../core";
import { limitNotice, nearNotices, type LimitNotice } from "./limits";
import { accountKey, plan, readUsage, takeUsage } from "./plan";
import { claudeAccounts } from "../accounts/store";
import { warning } from "./warning";
import { limitWarning } from "./warnAt";
import { savedWindows, windowOf } from "./windows";
import { GaugeIcon, PlanUsagePanel } from "./PlanUsagePanel";
import { UsagePage } from "./UsagePage";

declare module "../../core/events" {
  interface EventMap {
    "plan.limit": LimitNotice;
    "plan.near": { title: string; body: string };
  }
}

const PlanPopup = (props: ActivityBarPopupProps) => PlanUsagePanel({ ...props, plan });
const ANNOUNCED_KEY = "tenhand.planLimitAnnounced";

export const usageFeature: Feature = {
  id: "usage",
  activate(ctx) {
    ctx.track(toDisposable(plan.dispose));
    plan.refresh();

    const announced = savedWindows("tenhand.planNearAnnounced");
    const markAnnounced = () => announced.add(plan.near().map(windowOf), Date.now());
    createRoot((dispose) => {
      ctx.track(toDisposable(dispose));
      createEffect(
        on(plan.usage, () => {
          const notices = nearNotices(plan.near(), announced.load(), plan.now());
          markAnnounced();
          for (const notice of notices) ctx.events.emit("plan.near", notice);
        }),
      );
      // What a new percent puts over the line already shows, so it isn't news.
      createEffect(on(() => limitWarning.value().percent, markAnnounced, { defer: true }));
      // Runs on every reading, not only when the block changes: a reset can pass while the app is closed.
      createEffect(() => {
        if (plan.usage() === undefined) return;
        const blocking = plan.blocking();
        untrack(() => {
          const key = accountKey(ANNOUNCED_KEY);
          const [notice, announced] = limitNotice(blocking, localStorage.getItem(key), plan.now());
          if (announced) localStorage.setItem(key, announced);
          else localStorage.removeItem(key);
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
            takeUsage(event.payload.account, event.payload.usage);
            break;
          case "sidecar.ready":
            plan.refresh();
            break;
          case "session.ended": {
            const account = claudeAccounts.ofSession(event.payload.sessionId);
            if (account !== claudeAccounts.inUse()) readUsage(account);
            plan.refresh();
            break;
          }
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
