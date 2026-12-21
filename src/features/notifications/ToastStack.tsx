import { For, Match, Show, Switch } from "solid-js";
import type { InAppToast, InAppToasts } from "./inApp";
import "./ToastStack.css";

interface ToastProps {
  toast: InAppToast;
  onOpen(): void;
  onAction(target: string): void;
  onDismiss(): void;
}

function Toast(props: ToastProps) {
  const finished = () => props.toast.kind === "finished";
  const failed = () => props.toast.kind === "failed";
  const address = () => props.toast.kind === "address";
  const github = () => props.toast.kind === "github";
  const timed = () => finished() || address() || ((github() || props.toast.kind === "card") && !props.toast.urgent);
  return (
    <div class="toast" classList={{ needs: props.toast.kind === "permission" }}>
      <span class="toast-icon" aria-hidden="true">
        <Switch
          fallback={<span classList={{ "toast-dot": true, failed: failed() || (github() && props.toast.urgent) }} />}
        >
          <Match when={finished()}>
            <svg viewBox="0 0 16 16">
              <path d="M3 8.5l3 3 7-7" />
            </svg>
          </Match>
          <Match when={address()}>
            <svg viewBox="0 0 16 16" class="toast-globe">
              <circle cx="8" cy="8" r="5.75" />
              <path d="M2.5 8h11M8 2.25c1.7 1.7 2.4 3.6 2.4 5.75S9.7 12.05 8 13.75C6.3 12.05 5.6 10.15 5.6 8S6.3 3.95 8 2.25z" />
            </svg>
          </Match>
        </Switch>
      </span>
      <div class="toast-text">
        <b>{props.toast.title}</b>
        <span>{props.toast.body}</span>
        <div class="toast-actions">
          <Show
            when={props.toast.actions}
            fallback={
              <button type="button" class="toast-button" onClick={() => props.onOpen()}>
                {finished() ? "Review" : address() ? "Open preview" : "Open"}
              </button>
            }
          >
            {(actions) => (
              <For each={actions()}>
                {(action) => (
                  <button type="button" class="toast-button" onClick={() => props.onAction(action.target)}>
                    {action.label}
                  </button>
                )}
              </For>
            )}
          </Show>
          <button type="button" class="toast-button ghost" onClick={() => props.onDismiss()}>
            Dismiss
          </button>
        </div>
      </div>
      <button type="button" class="toast-close" aria-label="Dismiss" onClick={() => props.onDismiss()}>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M4 4l8 8M12 4l-8 8" />
        </svg>
      </button>
      <Show when={timed()}>
        <span class="toast-timer" aria-hidden="true">
          <i onAnimationEnd={() => props.onDismiss()} />
        </span>
      </Show>
    </div>
  );
}

export function ToastStack(props: {
  toasts: InAppToasts;
  onOpen(toast: InAppToast): void;
  onAction(toast: InAppToast, target: string): void;
}) {
  return (
    <div class="toasts" role="region" aria-label="Notifications" aria-live="polite">
      <For each={props.toasts.list()}>
        {(toast) => (
          <Toast
            toast={toast}
            onOpen={() => props.onOpen(toast)}
            onAction={(target) => props.onAction(toast, target)}
            onDismiss={() => props.toasts.dismiss(toast.id)}
          />
        )}
      </For>
    </div>
  );
}
