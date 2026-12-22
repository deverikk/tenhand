import { Show, type JSX } from "solid-js";
import "./Strip.css";

/** A line above the message box saying what holds the session up and what to do about it. */
export function Strip(props: {
  title: string;
  body?: JSX.Element;
  icon?: JSX.Element;
  failed?: boolean;
  onDismiss?(): void;
  below?: JSX.Element;
  children?: JSX.Element;
}) {
  return (
    <div class="strip" classList={{ tall: !!props.below }} role={props.failed ? "alert" : "status"}>
      <Show when={props.failed} fallback={<span class="strip-icon">{props.icon}</span>}>
        <span class="strip-mark" aria-hidden="true" />
      </Show>
      <div class="strip-text">
        <b>{props.title}</b>
        <Show when={props.body}>
          <span>{props.body}</span>
        </Show>
        <Show when={props.below}>
          <div class="strip-actions">{props.below}</div>
        </Show>
      </div>
      {props.children}
      <Show when={props.onDismiss}>
        <button type="button" class="strip-button quiet" aria-label="Dismiss" onClick={() => props.onDismiss?.()}>
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
          </svg>
        </button>
      </Show>
    </div>
  );
}
