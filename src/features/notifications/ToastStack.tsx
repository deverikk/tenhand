import { For, Show } from "solid-js";
import type { InAppToast, InAppToasts } from "./inApp";
import "./ToastStack.css";

interface ToastProps {
  toast: InAppToast;
  onOpen(): void;
  onDismiss(): void;
}

function Toast(props: ToastProps) {
  const finished = () => props.toast.kind === "finished";
  const failed = () => props.toast.kind === "failed";
  return (
    <div class="toast" classList={{ needs: props.toast.kind === "permission" }}>
      <span class="toast-icon" aria-hidden="true">
        <Show when={finished()} fallback={<span classList={{ "toast-dot": true, failed: failed() }} />}>
          <svg viewBox="0 0 16 16">
            <path d="M3 8.5l3 3 7-7" />
          </svg>
        </Show>
      </span>
      <div class="toast-text">
        <b>{props.toast.title}</b>
        <span>{props.toast.body}</span>
        <div class="toast-actions">
          <button type="button" class="toast-button" onClick={() => props.onOpen()}>
            {finished() ? "Review" : "Open"}
          </button>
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
      <Show when={finished()}>
        <span class="toast-timer" aria-hidden="true">
          <i onAnimationEnd={() => props.onDismiss()} />
        </span>
      </Show>
    </div>
  );
}

export function ToastStack(props: { toasts: InAppToasts; onOpen(toast: InAppToast): void }) {
  return (
    <div class="toasts" role="region" aria-label="Notifications" aria-live="polite">
      <For each={props.toasts.list()}>
        {(toast) => (
          <Toast toast={toast} onOpen={() => props.onOpen(toast)} onDismiss={() => props.toasts.dismiss(toast.id)} />
        )}
      </For>
    </div>
  );
}
