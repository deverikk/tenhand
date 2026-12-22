import { onCleanup, onMount } from "solid-js";
import { events } from "../../core";

/** Reads the files again when the page opens, when a session ends and when the window comes back. */
export function keepFresh(refresh: () => Promise<void>) {
  onMount(() => {
    const again = () => void refresh();
    again();
    const ended = events.on("sidecar.event", ({ payload }) => {
      if (payload.type === "session.ended") again();
    });
    addEventListener("focus", again);
    onCleanup(() => {
      ended.dispose();
      removeEventListener("focus", again);
    });
  });
}

export function moveInList(e: KeyboardEvent & { currentTarget: HTMLElement }) {
  const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (!step) return;
  const rows = [...e.currentTarget.querySelectorAll<HTMLElement>(".config-item")];
  const at = rows.indexOf(document.activeElement as HTMLElement);
  if (at < 0) return;
  e.preventDefault();
  rows[(at + step + rows.length) % rows.length]?.focus();
}
