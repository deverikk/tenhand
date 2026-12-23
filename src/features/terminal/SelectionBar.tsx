import { createSignal, onCleanup, onMount, Show } from "solid-js";
import { exitOnClose } from "../../ui/motion";
import { SendIcon } from "./icons";
import { terminalSettings } from "./settings";
import type { SessionTerminal } from "./terminals";
import "./SelectionBar.css";

const HEIGHT = 34;
const GAP = 6;

/** What to do with the text selected in a terminal, just below it. */
export function SelectionBar(props: { terminal: SessionTerminal }) {
  const { terminal } = props;
  const { term, element } = terminal;
  const [top, setTop] = createSignal<number | null>(null);
  let selecting = false;

  const place = () => {
    const at = term.getSelectionPosition();
    const screen = element.querySelector<HTMLElement>(".xterm-screen");
    if (selecting || !at || !screen || !term.getSelection().trim() || terminalSettings.value().copyOnSelect) {
      return setTop(null);
    }
    const row = screen.clientHeight / term.rows;
    const start = (at.start.y - term.buffer.active.viewportY) * row;
    const end = (at.end.y + 1 - term.buffer.active.viewportY) * row;
    if (end <= 0 || start >= screen.clientHeight) return setTop(null);
    const origin =
      screen.getBoundingClientRect().top - element.parentElement!.parentElement!.getBoundingClientRect().top;
    const below = end + GAP;
    const above = start - GAP - HEIGHT;
    const inside = below + HEIGHT <= screen.clientHeight ? below : Math.max(above, GAP);
    setTop(origin + inside);
  };

  onMount(() => {
    const down = (e: PointerEvent) => {
      if (e.button === 0) selecting = true;
    };
    const up = () => {
      if (!selecting) return;
      selecting = false;
      // xterm settles the selection on the mouseup that follows.
      setTimeout(() => {
        place();
        if (terminalSettings.value().copyOnSelect) terminal.copySelection();
      });
    };
    const changed = [term.onSelectionChange(place), term.onRender(place)];
    element.addEventListener("pointerdown", down);
    addEventListener("pointerup", up);
    addEventListener("pointercancel", up);
    onCleanup(() => {
      for (const listener of changed) listener.dispose();
      element.removeEventListener("pointerdown", down);
      removeEventListener("pointerup", up);
      removeEventListener("pointercancel", up);
    });
  });

  return (
    <Show when={top() !== null}>
      <div
        class="terminal-selection"
        role="toolbar"
        aria-label="Selected text"
        ref={(el) => exitOnClose(el)}
        style={{ top: `${top()}px` }}
        onPointerDown={(e) => e.preventDefault()}
      >
        <button
          type="button"
          class="terminal-selection-button to-claude"
          data-tip="Goes in the message box (Ctrl+Shift+Enter)"
          onClick={() => terminal.sendToClaude()}
        >
          <SendIcon />
          Send to Claude
        </button>
        <button
          type="button"
          class="terminal-selection-button"
          onClick={() => {
            terminal.copySelection();
            term.clearSelection();
            term.focus();
          }}
        >
          Copy
        </button>
        <button
          type="button"
          class="terminal-selection-button"
          onClick={() => {
            const text = term.getSelection().trim();
            term.clearSelection();
            terminal.setFinding(text.includes("\n") ? "" : text);
          }}
        >
          Find
        </button>
      </div>
    </Show>
  );
}
