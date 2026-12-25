import { createRoot, createSignal } from "solid-js";
import type { Side } from "./current";

const THRESHOLD = 6;

export interface DraggedSession {
  id: string;
  title: string;
  x: number;
  y: number;
  /** The half of the chat it would land on. */
  side: Side | null;
  /** The group in the list it would go to. */
  group: string | null;
  /** Where on the screen, once it is dragged out of the window. */
  out: [number, number] | null;
}

/** Where sessions can be dropped, while the chat is on screen. */
let area: (() => HTMLElement | undefined) | undefined;
export const setDropArea = (next: typeof area) => void (area = next);

const sideAt = (x: number, y: number): Side | null => {
  const box = area?.()?.getBoundingClientRect();
  if (!box?.width || x < box.left || x > box.right || y < box.top || y > box.bottom) return null;
  return x < box.left + box.width / 2 ? "left" : "right";
};

const outside = ({ clientX: x, clientY: y, screenX, screenY }: PointerEvent): [number, number] | null =>
  x < 0 || y < 0 || x > innerWidth || y > innerHeight ? [screenX, screenY] : null;

const groupAt = (x: number, y: number) =>
  document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-group]")?.dataset.group ?? null;

/** Dragging a session from the list onto the chat, a group or out of the window. */
export const sessionDrag = createRoot(() => {
  const [dragged, setDragged] = createSignal<DraggedSession | null>(null);
  let started: { id: string; title: string; x: number; y: number } | null = null;
  let onDrop: (dragged: DraggedSession) => void = () => {};

  const onMove = (e: PointerEvent) => {
    if (!started) return;
    if (!dragged() && Math.hypot(e.clientX - started.x, e.clientY - started.y) < THRESHOLD) return;
    const { id, title } = started;
    setDragged({
      id,
      title,
      x: e.clientX,
      y: e.clientY,
      side: sideAt(e.clientX, e.clientY),
      group: groupAt(e.clientX, e.clientY),
      out: outside(e),
    });
  };
  const stop = () => {
    started = null;
    setDragged(null);
    removeEventListener("pointermove", onMove);
    removeEventListener("pointerup", onUp);
    removeEventListener("pointercancel", stop);
    removeEventListener("keydown", onKey, true);
    removeEventListener("blur", stop);
  };
  const swallow = (e: Event) => {
    e.preventDefault();
    e.stopPropagation();
  };
  const onUp = () => {
    const last = dragged();
    stop();
    if (!last) return;
    // The click that ends a drag would open the session it started on.
    addEventListener("click", swallow, { capture: true, once: true });
    setTimeout(() => removeEventListener("click", swallow, true));
    onDrop(last);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || !dragged()) return;
    swallow(e);
    stop();
  };

  return {
    dragged,
    start(e: PointerEvent, session: { id: string; title: string }, drop: typeof onDrop) {
      if (e.button !== 0 || e.ctrlKey || e.shiftKey) return;
      started = { ...session, x: e.clientX, y: e.clientY };
      onDrop = drop;
      addEventListener("pointermove", onMove);
      addEventListener("pointerup", onUp);
      addEventListener("pointercancel", stop);
      addEventListener("keydown", onKey, true);
      addEventListener("blur", stop);
    },
  };
});
