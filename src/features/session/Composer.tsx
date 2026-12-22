import { createSignal, onMount, Show, type JSX } from "solid-js";
import { withShortcut } from "../../core";
import { AllowIcon } from "../../ui/commandIcons";
import { ClockIcon } from "../../ui/ClockIcon";
import { StopSquare } from "./QueueList";
import { SessionMenu } from "./SessionMenu";
import "./Composer.css";

/** When a message sent while Claude works goes out. */
export type SendWhen = "step" | "held" | "now";

const MENU_HEIGHT = 112;

interface ComposerProps {
  value: string;
  busy: boolean;
  stopping: boolean;
  /** Busy, but waiting for something: nothing moves. */
  paused?: boolean;
  // Writing still works while a plan limit holds Send back.
  held?: boolean;
  onInput(value: string): void;
  onSend(when: SendWhen): void;
  onStop(): void;
  /** Whether what Claude is doing can be stopped for a message. */
  canInterrupt?: boolean;
  /** Up in an empty box; returns whether it went anywhere. */
  onUp?(): boolean;
  lead?: JSX.Element;
  tools?: JSX.Element;
  textareaRef?(el: HTMLTextAreaElement): void;
  formRef?(el: HTMLFormElement): void;
  dropHint?: string;
  placeholder?: string;
}

export function Composer(props: ComposerProps) {
  let textarea!: HTMLTextAreaElement;
  const hasText = () => props.value.trim().length > 0;
  const canSend = () => (props.busy || !props.held) && hasText();
  const [menu, setMenu] = createSignal<{ x: number; y: number } | null>(null);
  let more: HTMLButtonElement | undefined;
  const send = (when: SendWhen) => {
    if (canSend()) props.onSend(when === "now" && !props.canInterrupt ? "step" : when);
  };

  onMount(() => {
    props.textareaRef?.(textarea);
    textarea.focus();
  });

  const submit = (e: SubmitEvent) => {
    e.preventDefault();
    send("step");
  };

  return (
    <form
      class="composer"
      classList={{ dropping: !!props.dropHint, busy: props.busy }}
      ref={(el) => props.formRef?.(el)}
      onSubmit={submit}
    >
      <Show when={props.dropHint}>
        <div class="drop-hint" aria-live="polite">
          {props.dropHint}
        </div>
      </Show>
      <Show when={props.busy && !props.paused}>
        <span class="composer-progress" aria-hidden="true">
          <span />
        </span>
      </Show>
      <textarea
        ref={textarea}
        rows={1}
        aria-label="Message Claude"
        placeholder={props.placeholder ?? (props.busy ? "Add something for Claude" : "Message Claude")}
        value={props.value}
        onInput={(e) => props.onInput(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.isComposing) return;
          const plain = !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;
          if (e.key === "ArrowUp" && plain && !props.value && props.onUp?.()) return e.preventDefault();
          if (e.key !== "Enter" || e.shiftKey) return;
          e.preventDefault();
          send(e.ctrlKey ? "now" : e.altKey ? "held" : "step");
        }}
      />
      <div class="composer-bar">
        <Show when={props.lead}>
          <div class="composer-lead">{props.lead}</div>
        </Show>
        <span class="composer-gap" />
        {props.tools}
        <Show when={props.busy}>
          <button
            type="button"
            class="send out"
            disabled={props.stopping}
            aria-label="Stop"
            data-tip={withShortcut("Stop", "session.current.stop")}
            onClick={() => props.onStop()}
          >
            <svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true">
              <rect x="3" y="3" width="10" height="10" rx="2" fill="currentColor" />
            </svg>
          </button>
        </Show>
        <Show when={props.busy && hasText()}>
          <button
            type="button"
            class="send-more"
            ref={more}
            aria-label="More ways to send"
            aria-haspopup="menu"
            aria-expanded={!!menu()}
            data-tip="More ways to send"
            onClick={(e) => {
              if (menu()) return setMenu(null);
              const box = e.currentTarget.getBoundingClientRect();
              setMenu({ x: box.right - 296, y: box.top - MENU_HEIGHT });
            }}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M4 6l4 4 4-4" />
            </svg>
          </button>
        </Show>
        <Show when={!props.busy || hasText()}>
          <button type="submit" class="send" disabled={!canSend()} aria-label="Send">
            <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
              <path
                d="M8 13V3M3.5 7.5 8 3l4.5 4.5"
                fill="none"
                stroke="currentColor"
                stroke-width="1.8"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
          </button>
        </Show>
        <Show when={menu()} keyed>
          {(at) => (
            <SessionMenu
              label="More ways to send"
              class="send-menu"
              at={at}
              trigger={more}
              actions={[
                { label: "Send after this step", icon: <AllowIcon />, shortcut: "Enter", run: () => send("step") },
                {
                  label: "Hold until Claude finishes",
                  icon: <ClockIcon />,
                  shortcut: "Alt+Enter",
                  run: () => send("held"),
                },
                {
                  label: "Stop and send now",
                  icon: <StopSquare />,
                  shortcut: "Ctrl+Enter",
                  disabledReason: props.canInterrupt ? undefined : "Nothing to stop right now",
                  run: () => send("now"),
                },
              ]}
              onClose={(refocus) => {
                setMenu(null);
                if (refocus) textarea.focus();
              }}
            />
          )}
        </Show>
      </div>
    </form>
  );
}
