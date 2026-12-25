import { Show } from "solid-js";
import type { HookRun } from "./hookRuns";
import { showingHooks } from "./showingHooks";
import "./HookLine.css";

const took = (ms: number | null) => (ms === null || ms < 100 ? "" : ` · ${(ms / 1000).toFixed(ms < 9950 ? 1 : 0)} s`);

export function HookLine(props: { hook: HookRun; all?: boolean; open: boolean; onToggle(): void }) {
  const shown = () => props.hook.result !== "quiet" || props.all || showingHooks.value().all;
  const says = () => {
    const { result, when, outcome } = props.hook;
    return result === "quiet" ? `${outcome} ${when}` : `${when} ${outcome}`;
  };
  const line = () => (
    <>
      <Show
        when={props.hook.result === "broken"}
        fallback={
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M10.5 2.5v6.7a3.3 3.3 0 1 1-6.6 0V7.5l2 2M9 2.5h3" />
          </svg>
        }
      >
        <span class="hook-broken" />
      </Show>
      <span>
        <b>Hook</b> {says()}
        {took(props.hook.ms)}
      </span>
    </>
  );
  return (
    <Show when={shown()}>
      <div class="hook" data-result={props.hook.result}>
        <Show when={props.hook.text} fallback={<p class="hook-line">{line()}</p>}>
          <button type="button" class="hook-line" aria-expanded={props.open} onClick={() => props.onToggle()}>
            {line()}
            <svg class="hook-chevron" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M6 4l4 4-4 4" />
            </svg>
          </button>
          <Show when={props.open}>
            <pre class="hook-text" tabIndex={0}>
              {props.hook.text}
            </pre>
          </Show>
        </Show>
      </div>
    </Show>
  );
}
