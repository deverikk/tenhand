import { Show } from "solid-js";
import type { PlanLimit } from "../session/protocol";
import { resetText } from "./limits";
import "./LimitBanner.css";

export function LimitBanner(props: { limit: PlanLimit; now: number }) {
  return (
    <div class="limit-banner" role="status">
      <span class="limit-banner-mark" aria-hidden="true" />
      <p>
        <b>{props.limit.label} reached</b>
        <Show when={props.limit.resetsAt}>{(at) => <span>Resets at {resetText(at(), props.now)}</span>}</Show>
      </p>
    </div>
  );
}
