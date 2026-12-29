import { For, onCleanup, onMount, Show } from "solid-js";
import { executeCommand, type ActivityBarPopupProps } from "../../core";
import { exitOnClose } from "../../ui/motion";
import type { PlanLimit } from "../session/protocol";
import { resetText, warns, type PlanState } from "./limits";
import { plan } from "./plan";
import "./PlanUsagePanel.css";

export function GaugeIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2.8 11.5a5.5 5.5 0 1 1 10.4 0" />
      <path d="M8 11.5 10.5 6.5" />
    </svg>
  );
}

export function PlanUsagePanel(props: ActivityBarPopupProps & { plan: PlanState }) {
  let panel!: HTMLDivElement;

  const onOutside = (e: Event) => {
    const target = e.target as Node;
    if (!panel.contains(target) && !props.anchor.contains(target)) props.onClose(false);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") props.onClose(true);
  };
  const place = () => {
    const box = props.anchor.getBoundingClientRect();
    panel.style.left = `${box.right + 8}px`;
    panel.style.bottom = `${Math.max(8, innerHeight - box.bottom)}px`;
  };

  onMount(() => {
    place();
    props.plan.refresh();
    addEventListener("pointerdown", onOutside, true);
    addEventListener("resize", place);
    addEventListener("keydown", onKeyDown);
    panel.focus();
  });
  onCleanup(() => {
    removeEventListener("pointerdown", onOutside, true);
    removeEventListener("resize", place);
    removeEventListener("keydown", onKeyDown);
  });

  const usage = () => props.plan.usage();

  return (
    <div
      class="plan-usage"
      role="dialog"
      aria-label="Plan usage"
      tabIndex={-1}
      ref={(el) => {
        panel = el;
        exitOnClose(el, document.body);
      }}
    >
      <div class="plan-usage-head">
        <b>Plan usage</b>
        <Show when={usage()?.plan}>{(name) => <span>{name()} plan</span>}</Show>
      </div>
      <For each={usage()?.limits ?? []} fallback={<p class="plan-usage-empty">No limits reported yet.</p>}>
        {(limit) => <LimitRow limit={limit} now={props.plan.now()} />}
      </For>
      <div class="menu-sep" role="presentation" />
      <button
        type="button"
        class="plan-usage-all"
        onClick={() => {
          props.onClose(false);
          void executeCommand("settings.open", { section: "notifications" });
        }}
      >
        Warn at
        <span>
          {props.plan.warnAt()}%
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="m6 3.5 4.5 4.5L6 12.5" />
          </svg>
        </span>
      </button>
      <button
        type="button"
        class="plan-usage-all"
        onClick={() => {
          props.onClose(false);
          void executeCommand("usage.show");
        }}
      >
        See all usage
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="m6 3.5 4.5 4.5L6 12.5" />
        </svg>
      </button>
    </div>
  );
}

export function LimitRow(props: { limit: PlanLimit; now: number }) {
  const fill = () => `translateX(${Math.min(100, Math.max(0, props.limit.percent)) - 100}%)`;
  return (
    <div
      class="plan-limit"
      classList={{ warn: warns(props.limit, plan.warnAt()), reached: props.limit.percent >= 100 }}
    >
      <div class="plan-limit-top">
        <b>{props.limit.label}</b>
        <span>{props.limit.percent}%</span>
      </div>
      <div
        class="plan-limit-bar"
        role="meter"
        aria-label={props.limit.label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.min(100, props.limit.percent)}
        aria-valuetext={`${props.limit.percent}%, warns at ${plan.warnAt()}%`}
      >
        <span class="plan-limit-track">
          <span style={{ transform: fill() }} />
        </span>
        <i style={{ left: `${plan.warnAt()}%` }} />
      </div>
      <Show when={props.limit.resetsAt}>
        {(at) => <span class="plan-limit-reset">Resets {resetText(at(), props.now)}</span>}
      </Show>
    </div>
  );
}
