import { createSignal, onCleanup } from "solid-js";

const THRESHOLD = 4;

interface Drop {
  id: string;
  group: "step" | "held";
  index: number;
  /** The row the line is drawn at, and on which side. */
  row: string;
  side: "before" | "after";
}

/** Dragging a waiting message by its handle. Nothing moves until it's dropped, as every move reaches Claude. */
export function createRowDrag(onDrop: (id: string, group: "step" | "held", index: number) => void) {
  const [drop, setDrop] = createSignal<Drop | null>(null);
  const [dragging, setDragging] = createSignal<string | null>(null);
  let started: { id: string; y: number } | null = null;

  const target = (id: string, x: number, y: number): Drop | null => {
    const row = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-queued]");
    const group = row?.dataset.group;
    if (!row || row.dataset.queued === id || (group !== "step" && group !== "held")) return null;
    const box = row.getBoundingClientRect();
    const side = y < box.top + box.height / 2 ? "before" : "after";
    const others = [...row.parentElement!.querySelectorAll<HTMLElement>(`[data-group="${group}"]`)].filter(
      (other) => other.dataset.queued !== id,
    );
    const index = others.indexOf(row) + (side === "after" ? 1 : 0);
    return { id, group, index, row: row.dataset.queued!, side };
  };

  const onMove = (e: PointerEvent) => {
    if (!started) return;
    if (!dragging() && Math.abs(e.clientY - started.y) < THRESHOLD) return;
    setDragging(started.id);
    setDrop(target(started.id, e.clientX, e.clientY));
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
    const at = drop();
    stop();
    if (at) onDrop(at.id, at.group, at.index);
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
    before: () => (drop()?.side === "before" ? drop()!.row : null),
    after: () => (drop()?.side === "after" ? drop()!.row : null),
    start(e: PointerEvent, id: string) {
      if (e.button !== 0) return;
      e.preventDefault();
      started = { id, y: e.clientY };
      addEventListener("pointermove", onMove);
      addEventListener("pointerup", onUp);
      addEventListener("pointercancel", stop);
      addEventListener("keydown", onKey, true);
      addEventListener("blur", stop);
    },
  };
}
