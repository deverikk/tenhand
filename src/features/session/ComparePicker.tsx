import { createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { clockTime, filesChanged, type Checkpoints } from "./checkpoints";
import { NOW, pickedPair, togglePick, type Picked } from "./compare";
import { shownPrompt } from "./linkedText";
import "./Rewind.css";
import "./ComparePicker.css";

const WIDTH = 380;

export function ComparePicker(props: {
  checkpoints: Checkpoints;
  at: { x: number; y: number };
  onClose(): void;
  onCompare(picked: Picked): void;
}) {
  let panel!: HTMLDivElement;
  const returnTo = document.activeElement as HTMLElement | null;
  const [picks, setPicks] = createSignal<string[]>([NOW]);
  const pair = () => pickedPair(props.checkpoints.checkpoints, picks());
  const role = (id: string) => {
    const picked = pair();
    if (!picked || !picks().includes(id)) return null;
    return picked.from.id === id ? "From" : "To";
  };
  const rows = () => [
    { id: NOW, title: "Now", detail: changed(props.checkpoints.nowFiles) },
    ...props.checkpoints.checkpoints
      .map((checkpoint, index) => ({
        id: checkpoint.id,
        title: shownPrompt(checkpoint.prompt).split("\n")[0],
        detail: `${clockTime(checkpoint.at)}, ${index ? changed(checkpoint.files) : "session started"}`,
      }))
      .reverse(),
  ];

  onMount(() => panel.focus());
  onCleanup(() => returnTo?.focus());
  const compare = () => {
    const picked = pair();
    if (picked) props.onCompare(picked);
  };

  return (
    <Portal>
      <div
        class="rewind-layer"
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          e.stopPropagation();
          props.onClose();
        }}
      >
        <div class="rewind-scrim" onClick={() => props.onClose()} />
        <div
          ref={panel}
          class="rewind"
          role="dialog"
          aria-label="Compare two checkpoints"
          tabindex="-1"
          style={{
            left: `${Math.max(8, Math.min(props.at.x, innerWidth - WIDTH - 8))}px`,
            top: `${props.at.y}px`,
            width: `${WIDTH}px`,
          }}
        >
          <h3>Compare two checkpoints</h3>
          <div class="compare-list">
            <For each={rows()}>
              {(row) => (
                <button
                  type="button"
                  class="compare-row"
                  aria-pressed={picks().includes(row.id)}
                  onClick={() => setPicks(togglePick(picks(), row.id))}
                >
                  <span class="compare-text">
                    <b>{row.title}</b>
                    <span>{row.detail}</span>
                  </span>
                  <Show when={role(row.id)}>{(word) => <span class="compare-tag">{word()}</span>}</Show>
                </button>
              )}
            </For>
          </div>
          <div class="rewind-foot">
            <span class="rewind-hint">Nothing changes on disk.</span>
            <button type="button" class="rewind-btn quiet" onClick={() => props.onClose()}>
              Cancel
            </button>
            <button type="button" class="rewind-btn primary" disabled={!pair()} onClick={compare}>
              Compare
            </button>
          </div>
        </div>
      </div>
    </Portal>
  );
}

const changed = (files: number) => (files ? `${filesChanged(files)} changed` : "no changes");
