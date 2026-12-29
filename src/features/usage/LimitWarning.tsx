import { Show } from "solid-js";
import { openActivityBarPopup } from "../../core";
import { Strip } from "../../ui/Strip";
import { resetText } from "./limits";
import { plan } from "./plan";
import { GaugeIcon } from "./PlanUsagePanel";
import { warning } from "./warning";

const inSentence = (name: string) => name.charAt(0).toLowerCase() + name.slice(1);

export function LimitWarning() {
  return (
    <Show when={!plan.blocking() && warning.shown()}>
      {(limit) => (
        <Strip
          icon={<GaugeIcon />}
          title={`${limit().percent}% of your ${inSentence(limit().name)} used`}
          body={limit().resetsAt ? `Resets at ${resetText(limit().resetsAt, plan.now())}` : undefined}
          onDismiss={() => warning.dismiss(limit())}
        >
          <Show when={plan.usage()}>
            <button type="button" class="strip-button quiet" onClick={() => openActivityBarPopup("usage")}>
              Usage
            </button>
          </Show>
        </Strip>
      )}
    </Show>
  );
}
