import { createSignal, onCleanup, onMount, Show, type JSX } from "solid-js";
import { Portal } from "solid-js/web";
import { placeBelow } from "./placeBelow";
import "./StartPopover.css";

export function SendBackPopover(props: {
  anchor: HTMLElement;
  label: string;
  /** Enter makes a new line and Ctrl+Enter sends. */
  long?: boolean;
  canSend?(text: string): boolean;
  children?: JSX.Element;
  /** One more button at the start of the last row. */
  other?: JSX.Element;
  onSend(text: string): Promise<unknown>;
  onClose(): void;
}) {
  let popover!: HTMLFormElement;
  let field!: HTMLTextAreaElement;
  const [text, setText] = createSignal("");
  const [error, setError] = createSignal("");
  const [sending, setSending] = createSignal(false);

  const canSend = () => props.canSend?.(text()) ?? true;
  const close = () => {
    props.onClose();
    props.anchor.focus();
  };
  const send = async () => {
    if (sending() || !canSend()) return;
    setSending(true);
    try {
      await props.onSend(text());
      props.onClose();
    } catch (reason) {
      setError(String(reason).replace(/^Error: /, ""));
      setSending(false);
    }
  };

  const onOutside = (e: PointerEvent) => {
    if (!popover.contains(e.target as Element)) props.onClose();
  };
  const resized = new ResizeObserver(() => placeBelow(popover, props.anchor));
  onMount(() => {
    placeBelow(popover, props.anchor);
    resized.observe(popover);
    field.focus();
    addEventListener("pointerdown", onOutside, true);
  });
  onCleanup(() => {
    resized.disconnect();
    removeEventListener("pointerdown", onOutside, true);
  });

  return (
    <Portal>
      <form
        class="start-popover"
        role="dialog"
        aria-labelledby="send-back-label"
        ref={popover}
        onContextMenu={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") close();
          else if (e.key === "Enter" && (props.long ? e.ctrlKey : !e.shiftKey) && !e.isComposing && e.target === field)
            void send();
          else return;
          e.preventDefault();
          e.stopPropagation();
        }}
      >
        <label class="start-field">
          <span id="send-back-label">{props.label}</span>
          <textarea
            ref={field}
            class="start-input start-area"
            rows={props.long ? 3 : 2}
            value={text()}
            onInput={(e) => setText(e.currentTarget.value)}
          />
        </label>
        {props.children}
        <Show when={error()}>
          <span class="board-plan-error" role="alert">
            {error()}
          </span>
        </Show>
        <div class="start-foot">
          {props.other}
          <button type="button" class="board-button ghost" onClick={close}>
            Cancel
          </button>
          <button type="submit" class="board-button primary" disabled={sending() || !canSend()}>
            Send back
          </button>
        </div>
      </form>
    </Portal>
  );
}
