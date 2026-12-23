import { createMemo, createResource, Show } from "solid-js";
import type { Tray } from "./attachmentTray";
import "./PastedPanel.css";

/** A long paste opened from its tile, to read or change before it goes. */
export function PastedPanel(props: { tray: Tray; id: string; onInsert(text: string): void; onClose(): void }) {
  const [text, { refetch }] = createResource(
    () => props.id,
    (id) => props.tray.textOf(id).catch(() => ""),
  );
  const current = () => props.tray.items().find((item) => item.id === props.id);
  const covered = createMemo(() => current()?.covers?.length ?? 0);
  return (
    <Show when={current()}>
      <section
        class="pasted-panel"
        aria-label={current()!.name}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          e.preventDefault();
          e.stopPropagation();
          props.onClose();
        }}
      >
        <div class="pasted-head">
          <b>{current()!.name}</b>
          <button
            type="button"
            class="queue-button quiet"
            onClick={async () => props.onInsert(await props.tray.textOf(props.id))}
          >
            Put it in the message
          </button>
          <button type="button" class="queue-button quiet" onClick={() => props.onClose()}>
            Close
          </button>
        </div>
        <Show when={covered()}>
          <div class="pasted-covered">
            <span>
              {covered() === 1
                ? "1 line has what looks like a key or password. It goes covered with dots."
                : `${covered()} lines have what looks like a key or password. They go covered with dots.`}
            </span>
            <button
              type="button"
              class="queue-button quiet"
              onClick={() => {
                props.tray.uncover(props.id);
                void refetch();
              }}
            >
              Uncover
            </button>
          </div>
        </Show>
        <Show when={text() !== undefined}>
          <textarea
            aria-label={current()!.name}
            spellcheck={false}
            ref={(el) => queueMicrotask(() => (el.focus(), el.setSelectionRange(0, 0), (el.scrollTop = 0)))}
            value={text()}
            onInput={(e) => props.tray.editText(props.id, e.currentTarget.value)}
          />
        </Show>
      </section>
    </Show>
  );
}
