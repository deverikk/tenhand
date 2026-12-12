import { toDisposable, type Feature } from "../../core";
import { plan } from "./plan";
import { GaugeIcon, PlanUsagePanel } from "./PlanUsagePanel";

export const usageFeature: Feature = {
  id: "usage",
  activate(ctx) {
    ctx.track(toDisposable(plan.dispose));
    plan.refresh();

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
            if (event.payload.message.type === "rate_limit_event") plan.refresh();
            break;
        }
      }),
    );
  },
};
