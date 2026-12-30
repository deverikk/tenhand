import { createSignal, onCleanup } from "solid-js";

const PIN_THRESHOLD = 48;
const SCROLL_UP_KEYS = new Set(["ArrowUp", "PageUp", "Home"]);
const SCROLL_DOWN_KEYS = new Set(["ArrowDown", "PageDown", "End", " "]);

export function createFollowScroll() {
  let scroller: HTMLElement | undefined;
  let intent: "down" | "up" | "drag" = "down";
  let lastTop = 0;
  let holds = 0;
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
      if (scroller?.clientHeight) lastTop = scroller.scrollTop;
      if (intent === "down" && !holds) pinIfAtEnd();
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
    ref(el: HTMLElement) {
      scroller = el;
      // Moving or hiding a pane takes it out of the page, which resets scrollTop without a scroll
      // event, so the message list would keep drawing rows for a position it is no longer at.
      let away = false;
      const observer = new ResizeObserver(([entry]) => {
        if (!entry.contentRect.height) {
          away = true;
          return;
        }
        if (!away) {
          // The message box and what sits on it take their room from the chat.
          if (pinned()) el.scrollTop = el.scrollHeight;
          return;
        }
        away = false;
        el.scrollTop = pinned() ? el.scrollHeight : lastTop;
        el.dispatchEvent(new Event("scroll"));
      });
      observer.observe(el);
      onCleanup(() => observer.disconnect());
    },
    scroller: () => scroller,
    jumpToEnd() {
      intent = "down";
      setPinned(true);
      if (scroller) scroller.scrollTop = scroller.scrollHeight;
    },
    letGo() {
      setPinned(false);
      // The scroll event of a jump to the end just before this comes a frame late, and would pin it again.
      holds++;
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          holds--;
          if (intent === "down" && !holds) pinIfAtEnd();
        }),
      );
    },
    followEnd() {
      if (pinned() && scroller) scroller.scrollTop = scroller.scrollHeight;
    },
  };
}
