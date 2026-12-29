import { createSignal, For, Match, Show, Switch } from "solid-js";
import type { InAppToast, InAppToasts } from "./inApp";
import { AppMark } from "../../ui/AppMark";
import { createGlide, exitInPlace } from "../../ui/motion";
import { GaugeIcon } from "../usage";
import "./ToastStack.css";

interface ToastProps {
  toast: InAppToast;
  onOpen(): void;
  onAction(target: string): void;
  onReply(option: number | null, text: string): void;
  onDecide(decision: "allow" | "deny"): void;
  onDismiss(): void;
}

function Reply(props: { options: string[]; onReply(option: number | null, text: string): void }) {
  const [text, setText] = createSignal("");
  return (
    <>
      <Show when={props.options.length}>
        <div class="toast-actions">
          <For each={props.options}>
            {(option, index) => (
              <button type="button" class="toast-button" onClick={() => props.onReply(index(), "")}>
                {option}
              </button>
            )}
          </For>
        </div>
      </Show>
      <form
        class="toast-reply"
        onSubmit={(e) => {
          e.preventDefault();
          if (text().trim()) props.onReply(null, text());
        }}
      >
        <input
          class="toast-input"
          aria-label="Your reply"
          placeholder="Type a reply"
          value={text()}
          onInput={(e) => setText(e.currentTarget.value)}
        />
        <button type="submit" class="toast-button" disabled={!text().trim()}>
          Send
        </button>
      </form>
    </>
  );
}

function Toast(props: ToastProps) {
  const finished = () => props.toast.kind === "finished";
  const failed = () => props.toast.kind === "failed";
  const address = () => props.toast.kind === "address";
  const github = () => props.toast.kind === "github";
  const limit = () => props.toast.kind === "limit";
  const timed = () =>
    finished() || limit() || address() || ((github() || props.toast.kind === "card") && !props.toast.urgent);
  return (
    <div
      class="toast"
      classList={{ needs: props.toast.kind === "permission" }}
      data-toast={props.toast.id}
      ref={(el) => exitInPlace(el, "toast-out var(--dur-exit) var(--ease-in) forwards")}
    >
      <span class="toast-icon" classList={{ quiet: limit() }} aria-hidden="true">
        <Switch
          fallback={<span classList={{ "toast-dot": true, failed: failed() || (github() && props.toast.urgent) }} />}
        >
          <Match when={props.toast.aboutApp}>
            <AppMark class="toast-mark" />
          </Match>
          <Match when={finished()}>
            <svg viewBox="0 0 16 16">
              <path d="M3 8.5l3 3 7-7" />
            </svg>
          </Match>
          <Match when={limit()}>
            <GaugeIcon />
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
        <Show when={props.toast.reply}>
          {(reply) => <Reply options={reply().options} onReply={(option, text) => props.onReply(option, text)} />}
        </Show>
        <div class="toast-actions">
          <Show when={props.toast.approvable}>
            <button type="button" class="toast-button primary" onClick={() => props.onDecide("allow")}>
              Approve
            </button>
            <button type="button" class="toast-button" onClick={() => props.onDecide("deny")}>
              Deny
            </button>
          </Show>
          <Show
            when={props.toast.actions}
            fallback={
              <button
                type="button"
                class="toast-button"
                classList={{ ghost: props.toast.approvable }}
                onClick={() => props.onOpen()}
              >
                {address() ? "Open preview" : "Open"}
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
          <Show when={!props.toast.approvable}>
            <button type="button" class="toast-button ghost" onClick={() => props.onDismiss()}>
              Dismiss
            </button>
          </Show>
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
  onReply(toast: InAppToast, option: number | null, text: string): void;
  onDecide(toast: InAppToast, decision: "allow" | "deny"): void;
}) {
  let stack: HTMLDivElement | undefined;
  createGlide({ host: () => stack, item: "toast", order: () => props.toasts.list() });
  return (
    <div class="toasts" ref={stack} role="region" aria-label="Notifications" aria-live="polite">
      <For each={props.toasts.list()}>
        {(toast) => (
          <Toast
            toast={toast}
            onOpen={() => props.onOpen(toast)}
            onAction={(target) => props.onAction(toast, target)}
            onReply={(option, text) => props.onReply(toast, option, text)}
            onDecide={(decision) => props.onDecide(toast, decision)}
            onDismiss={() => props.toasts.dismiss(toast.id)}
          />
        )}
      </For>
    </div>
  );
}
