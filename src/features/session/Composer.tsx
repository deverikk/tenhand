import { onMount, Show, type JSX } from "solid-js";
import { withShortcut } from "../../core";
import "./Composer.css";

interface ComposerProps {
  value: string;
  busy: boolean;
  stopping: boolean;
  /** Busy, but waiting for something: nothing moves. */
  paused?: boolean;
  // Writing still works while a plan limit holds Send back.
  held?: boolean;
  onInput(value: string): void;
  onSend(): void;
  onStop(): void;
  lead?: JSX.Element;
  tools?: JSX.Element;
  textareaRef?(el: HTMLTextAreaElement): void;
  formRef?(el: HTMLFormElement): void;
  dropHint?: string;
  placeholder?: string;
}

export function Composer(props: ComposerProps) {
  let textarea!: HTMLTextAreaElement;
  const canSend = () => !props.busy && !props.held && props.value.trim().length > 0;

  onMount(() => {
    props.textareaRef?.(textarea);
    textarea.focus();
  });

  const submit = (e: SubmitEvent) => {
    e.preventDefault();
    if (canSend()) props.onSend();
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
        placeholder={props.placeholder ?? "Message Claude"}
        value={props.value}
        onInput={(e) => props.onInput(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
          e.preventDefault();
          e.currentTarget.form?.requestSubmit();
        }}
      />
      <div class="composer-bar">
        <Show when={props.lead}>
          <div class="composer-lead">{props.lead}</div>
        </Show>
        <span class="composer-gap" />
        {props.tools}
        <Show
          when={props.busy}
          fallback={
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
          }
        >
          <button
            type="button"
            class="send"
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
      </div>
    </form>
  );
}
