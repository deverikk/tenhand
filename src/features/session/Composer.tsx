import { onMount, Show, type JSX } from "solid-js";
import "./Composer.css";

interface ComposerProps {
  value: string;
  busy: boolean;
  stopping: boolean;
  onInput(value: string): void;
  onSend(): void;
  onStop(): void;
  tools?: JSX.Element;
  textareaRef?(el: HTMLTextAreaElement): void;
  formRef?(el: HTMLFormElement): void;
  dropHint?: string;
  placeholder?: string;
}

export function Composer(props: ComposerProps) {
  let textarea!: HTMLTextAreaElement;
  const canSend = () => !props.busy && props.value.trim().length > 0;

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
      classList={{ dropping: !!props.dropHint }}
      ref={(el) => props.formRef?.(el)}
      onSubmit={submit}
    >
      <Show when={props.dropHint}>
        <div class="drop-hint" aria-live="polite">
          {props.dropHint}
        </div>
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
      {props.tools}
      <Show
        when={props.busy}
        fallback={
          <button type="submit" class="send" disabled={!canSend()} aria-label="Send">
            <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
              <path
                d="M8 13V3M3.5 7.5 8 3l4.5 4.5"
                fill="none"
                stroke="currentColor"
                stroke-width="1.6"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
          </button>
        }
      >
        <button type="button" class="send" disabled={props.stopping} aria-label="Stop" onClick={() => props.onStop()}>
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
            <rect x="4" y="4" width="8" height="8" rx="1.5" fill="currentColor" />
          </svg>
        </button>
      </Show>
    </form>
  );
}
