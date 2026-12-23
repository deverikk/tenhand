import { onCleanup, onMount, Show } from "solid-js";
import { CheckList } from "./CheckList";
import { isMissing, summary } from "./checks";
import { readiness } from "./readiness";
import "../../ui/Confirm.css";
import "./FirstRun.css";

export function FirstRun(props: { onDone(): void }) {
  let dialog!: HTMLDivElement;
  let title!: HTMLHeadingElement;
  const returnTo = document.activeElement as HTMLElement | null;
  const missing = () => isMissing(readiness.checks() ?? []);
  onMount(() => title.focus());
  onCleanup(() => returnTo?.focus());

  const onKeyDown = (e: KeyboardEvent) => {
    e.stopPropagation();
    if (e.key !== "Tab") return;
    const stops = [...dialog.querySelectorAll<HTMLElement>("button")];
    const index = stops.indexOf(document.activeElement as HTMLElement);
    const next = index < 0 && e.shiftKey ? stops.length - 1 : index + (e.shiftKey ? -1 : 1);
    e.preventDefault();
    stops[(next + stops.length) % stops.length]?.focus();
  };

  return (
    <div class="first-run" onKeyDown={onKeyDown}>
      <div class="confirm" role="dialog" aria-modal="true" aria-labelledby="first-run-title" ref={dialog}>
        <div class="first-run-scroll">
          <svg class="first-run-mark" viewBox="10 10 290 290" aria-hidden="true">
            <rect x="10" y="10" width="290" height="290" rx="72" fill="#1D1D1F" />
            <rect
              x="14"
              y="14"
              width="282"
              height="282"
              rx="68"
              fill="none"
              stroke="rgb(255 255 255 / 0.12)"
              stroke-width="8"
            />
            <rect x="74" y="85" width="161" height="50" rx="25" fill="#C8A97A" />
            <path d="M130 85H179V204a24.5 24.5 0 0 1-49 0Z" fill="#F5F5F7" />
            <path d="M130 85H179V134Z" fill="#C8A97A" />
          </svg>
          <h2 id="first-run-title" tabindex="-1" ref={title}>
            Welcome to Tenhand
          </h2>
          <p role="status">{summary(readiness.checks() ?? [])}</p>
          <CheckList />
        </div>
        <div class="confirm-foot">
          <Show
            when={missing()}
            fallback={
              <button
                type="button"
                class="confirm-action"
                ref={(button) => queueMicrotask(() => button.focus())}
                onClick={() => props.onDone()}
              >
                Continue
              </button>
            }
          >
            <button
              type="button"
              class="first-run-skip"
              data-tip="You can check again in Settings"
              onClick={() => props.onDone()}
            >
              Continue anyway
            </button>
            <button
              type="button"
              class="confirm-action"
              aria-disabled={readiness.checking()}
              onClick={() => void readiness.check()}
            >
              {readiness.checking() ? "Checking…" : "Check again"}
            </button>
          </Show>
        </div>
      </div>
    </div>
  );
}
