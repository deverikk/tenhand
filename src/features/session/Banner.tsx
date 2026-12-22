import { Show } from "solid-js";
import { Spinner } from "../../ui/Spinner";
import "./Banner.css";

export interface Notice {
  source: "sidecar" | "session";
  tone: "info" | "error";
  /** Something is under way, so it shows a spinner. */
  busy?: boolean;
  message: string;
  action?: { label: string; run(): void };
}

export function Banner(props: { notice: Notice; onDismiss(): void }) {
  return (
    <div
      class="banner"
      classList={{ error: props.notice.tone === "error" }}
      role={props.notice.tone === "error" ? "alert" : "status"}
    >
      <span class="banner-icon" aria-hidden="true">
        <Show when={!props.notice.busy} fallback={<Spinner />}>
          <svg viewBox="0 0 16 16">
            <circle cx="8" cy="8" r="6" />
            <path d="M8 5v3.5M8 11h.01" />
          </svg>
        </Show>
      </span>
      <p class="banner-text">{props.notice.message}</p>
      <Show when={props.notice.action}>
        {(action) => (
          <button type="button" class="banner-action" onClick={() => action().run()}>
            {action().label}
          </button>
        )}
      </Show>
      <Show when={props.notice.tone === "error"}>
        <button type="button" class="banner-close" aria-label="Dismiss" onClick={() => props.onDismiss()}>
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M4.5 4.5l7 7m0-7l-7 7" />
          </svg>
        </button>
      </Show>
    </div>
  );
}
