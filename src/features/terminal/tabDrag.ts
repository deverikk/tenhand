import { createSignal, onCleanup } from "solid-js";

const THRESHOLD = 4;

/** Dragging a tab along its strip. It moves when it's dropped. */
export function createTabDrag(onDrop: (id: string, index: number) => void) {
  const [dragging, setDragging] = createSignal<string | null>(null);
  const [drop, setDrop] = createSignal<{ index: number; row: string; side: "before" | "after" } | null>(null);
  let started: { id: string; x: number; strip: HTMLElement } | null = null;

  const onMove = (e: PointerEvent) => {
    if (!started || (!dragging() && Math.abs(e.clientX - started.x) < THRESHOLD)) return;
    const { id, strip } = started;
    setDragging(id);
    const others = [...strip.querySelectorAll<HTMLElement>("[data-terminal]")].filter(
      (tab) => tab.dataset.terminal !== id,
    );
    if (!others.length) return;
    const middle = (tab: HTMLElement) => tab.getBoundingClientRect().left + tab.offsetWidth / 2;
    const index = others.filter((tab) => middle(tab) < e.clientX).length;
    const beside = others[index] ?? others[index - 1];
    setDrop({ index, row: beside.dataset.terminal!, side: others[index] ? "before" : "after" });
  };
  const stop = () => {
    started = null;
    setDragging(null);
    setDrop(null);
    removeEventListener("pointermove", onMove);
    removeEventListener("pointerup", onUp);
    removeEventListener("pointercancel", stop);
    removeEventListener("keydown", onKey, true);
    removeEventListener("blur", stop);
  };
  const onUp = () => {
    const id = dragging();
    const at = drop();
    stop();
    if (id && at) onDrop(id, at.index);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    stop();
  };
  onCleanup(stop);

  return {
    dragging,
    mark: (id: string) => (drop()?.row === id ? drop()!.side : null),
    start(e: PointerEvent, id: string, strip: HTMLElement) {
      if (e.button !== 0) return;
      started = { id, x: e.clientX, strip };
      addEventListener("pointermove", onMove);
      addEventListener("pointerup", onUp);
      addEventListener("pointercancel", stop);
      addEventListener("keydown", onKey, true);
      addEventListener("blur", stop);
    },
  };
}
