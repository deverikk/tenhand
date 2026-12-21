import { createSignal, onCleanup } from "solid-js";
import type { Card } from "./cards";
import type { ColumnId } from "./columns";

export interface Drag {
  card: Card;
  x: number;
  y: number;
  grabX: number;
  grabY: number;
  width: number;
  height: number;
  over: ColumnId | null;
  index: number;
}

const THRESHOLD = 4;

// Pointer events rather than HTML drag and drop, so the lifted card can be drawn like the design.
export function createCardDrag(onDrop: (drag: Drag) => void) {
  const [drag, setDrag] = createSignal<Drag | null>(null);
  let pending: { card: Card; element: HTMLElement; startX: number; startY: number } | null = null;

  const target = (x: number, y: number, card: Card) => {
    const column = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-column]");
    if (!column) return { over: null, index: 0 };
    const others = [...column.querySelectorAll<HTMLElement>("[data-card]")].filter(
      (element) => element.dataset.card !== String(card.id),
    );
    const index = others.filter((element) => {
      const box = element.getBoundingClientRect();
      return box.top + box.height / 2 < y;
    }).length;
    return { over: column.dataset.column as ColumnId, index };
  };

  const onMove = (e: PointerEvent) => {
    const shown = drag();
    if (shown) {
      setDrag({ ...shown, x: e.clientX, y: e.clientY, ...target(e.clientX, e.clientY, shown.card) });
      return;
    }
    if (!pending || Math.hypot(e.clientX - pending.startX, e.clientY - pending.startY) < THRESHOLD) return;
    const box = pending.element.getBoundingClientRect();
    setDrag({
      card: pending.card,
      x: e.clientX,
      y: e.clientY,
      grabX: pending.startX - box.left,
      grabY: pending.startY - box.top,
      width: box.width,
      height: box.height,
      ...target(e.clientX, e.clientY, pending.card),
    });
  };

  const stop = () => {
    pending = null;
    setDrag(null);
    removeEventListener("pointermove", onMove);
    removeEventListener("pointerup", onUp);
    removeEventListener("pointercancel", stop);
    removeEventListener("keydown", onKey, true);
    removeEventListener("blur", stop);
  };

  const onUp = () => {
    const shown = drag();
    stop();
    if (shown) {
      // The click that ends a drag shouldn't also act on the card under it.
      const swallow = (e: MouseEvent) => e.stopPropagation();
      addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => removeEventListener("click", swallow, { capture: true }));
      onDrop(shown);
    }
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    stop();
  };

  onCleanup(stop);

  return {
    drag,
    start(e: PointerEvent, card: Card) {
      if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
      pending = { card, element: e.currentTarget as HTMLElement, startX: e.clientX, startY: e.clientY };
      addEventListener("pointermove", onMove);
      addEventListener("pointerup", onUp);
      addEventListener("pointercancel", stop);
      addEventListener("keydown", onKey, true);
      addEventListener("blur", stop);
    },
  };
}
