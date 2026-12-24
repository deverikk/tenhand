import { createMemo, For, Show } from "solid-js";
import { executeCommand } from "../../core";
import { fileTarget } from "./details";
import { memoriesLabel, memoriesOf, type Memory } from "./memories";
import type { Turn } from "./messages";
import "./MemoriesLine.css";

const Book = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d="M3 3.5h4a1 1 0 0 1 1 1v8a1 1 0 0 0-1-1H3zM13 3.5H9a1 1 0 0 0-1 1v8a1 1 0 0 1 1-1h4z" />
  </svg>
);

export function MemoriesLine(props: { turn: Turn; cwd: string; open: boolean; onToggle(): void }) {
  const memories = createMemo(() => memoriesOf(props.turn));
  const all = () => [...memories().used, ...memories().saved];
  const row = (memory: Memory) => {
    const text = (
      <>
        <Book />
        <span class="memory-title">{memory.title}</span>
        <span class="memory-whose">
          {memories().saved.includes(memory) && memories().used.length ? `${memory.whose}, saved now` : memory.whose}
        </span>
      </>
    );
    const show = () =>
      void Promise.resolve(executeCommand("session.showFile", fileTarget(memory.path, props.cwd))).catch((error) =>
        console.error("[session] could not open a memory", error),
      );
    return /^https?:/.test(memory.path) ? (
      <div class="memory">{text}</div>
    ) : (
      <button type="button" class="memory" data-tip="Open the memory file" onClick={show}>
        {text}
      </button>
    );
  };
  return (
    <Show when={all().length}>
      <div class="memories">
        <button type="button" class="looked-line" aria-expanded={props.open} onClick={() => props.onToggle()}>
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M6 4l4 4-4 4" />
          </svg>
          {memoriesLabel(memories().used.length, memories().saved.length)}
        </button>
        <Show when={props.open}>
          <div class="memory-list">
            <For each={all()}>{row}</For>
          </div>
        </Show>
      </div>
    </Show>
  );
}
