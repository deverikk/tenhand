import { createSignal } from "solid-js";

const PIN_THRESHOLD = 48;
const SCROLL_UP_KEYS = new Set(["ArrowUp", "PageUp", "Home"]);
const SCROLL_DOWN_KEYS = new Set(["ArrowDown", "PageDown", "End", " "]);

export function createFollowScroll() {
  let scroller: HTMLElement | undefined;
  let intent: "down" | "up" | "drag" = "down";
  const [pinned, setPinned] = createSignal(true);

  const distanceFromEnd = () => (scroller ? scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight : 0);

  // Follow scrolls fire scroll events a frame late, so only the user's last input decides re-pinning.
  const release = (next: typeof intent) => {
    intent = next;
    if (scroller && scroller.scrollTop > 0) setPinned(false);
  };

  const pinIfAtEnd = () => {
    if (distanceFromEnd() < PIN_THRESHOLD) setPinned(true);
  };

  const endDrag = () => {
    intent = "down";
    pinIfAtEnd();
  };

  const handlers = {
    onScroll: () => {
      if (intent === "down") pinIfAtEnd();
    },
    onWheel: (e: WheelEvent) => {
      if (e.deltaY < 0) release("up");
      else intent = "down";
    },
    onKeyDown: (e: KeyboardEvent) => {
      if (SCROLL_UP_KEYS.has(e.key)) release("up");
      else if (SCROLL_DOWN_KEYS.has(e.key)) intent = "down";
    },
    onPointerDown: (e: PointerEvent) => {
      if (e.target !== scroller) return;
      release("drag");
      addEventListener("pointerup", endDrag, { once: true });
    },
    onTouchMove: () => release("drag"),
    onTouchEnd: endDrag,
  };

  return {
    pinned,
    handlers,
    ref: (el: HTMLElement) => (scroller = el),
    scroller: () => scroller,
    jumpToEnd() {
      intent = "down";
      setPinned(true);
      if (scroller) scroller.scrollTop = scroller.scrollHeight;
    },
    followEnd() {
      if (pinned() && scroller) scroller.scrollTop = scroller.scrollHeight;
    },
  };
}
