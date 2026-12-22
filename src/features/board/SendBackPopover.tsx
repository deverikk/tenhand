import { createSignal, onCleanup, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import "./StartPopover.css";

const EDGE = 8;

export function SendBackPopover(props: {
  anchor: HTMLElement;
  onSend(text: string): Promise<unknown>;
  onClose(): void;
}) {
  let popover!: HTMLFormElement;
  let field!: HTMLTextAreaElement;
  const [text, setText] = createSignal("");
  const [error, setError] = createSignal("");
  const [sending, setSending] = createSignal(false);

  const close = () => {
    props.onClose();
    props.anchor.focus();
  };
  const send = async () => {
    if (sending()) return;
    setSending(true);
    try {
      await props.onSend(text());
      props.onClose();
    } catch (reason) {
      setError(String(reason));
      setSending(false);
    }
  };

  const onOutside = (e: PointerEvent) => {
    if (!popover.contains(e.target as Element)) props.onClose();
  };
  onMount(() => {
    const box = props.anchor.getBoundingClientRect();
    const own = popover.getBoundingClientRect();
    popover.style.left = `${Math.max(EDGE, Math.min(box.left, innerWidth - own.width - EDGE))}px`;
    const below = box.bottom + 6;
    popover.style.top = `${below + own.height > innerHeight - EDGE ? Math.max(EDGE, box.top - own.height - 6) : below}px`;
    field.focus();
    addEventListener("pointerdown", onOutside, true);
  });
  onCleanup(() => removeEventListener("pointerdown", onOutside, true));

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
          else if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.target === field) void send();
          else return;
          e.preventDefault();
          e.stopPropagation();
        }}
      >
        <label class="start-field">
          <span id="send-back-label">What should change in the plan?</span>
          <textarea
            ref={field}
            class="start-input start-area"
            rows={2}
            value={text()}
            onInput={(e) => setText(e.currentTarget.value)}
          />
        </label>
        <Show when={error()}>
          <span class="board-plan-error" role="alert">
            {error()}
          </span>
        </Show>
        <div class="start-foot">
          <button type="button" class="board-button ghost" onClick={close}>
            Cancel
          </button>
          <button type="submit" class="board-button primary" disabled={sending()}>
            Send back
          </button>
        </div>
      </form>
    </Portal>
  );
}
