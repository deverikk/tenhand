import "./Scrollbars.css";

const IDLE_MS = 900;
const timers = new WeakMap<Element, number>();

// Webviews only let the thumb colour change, so a class marks recent scrolling.
export function trackScrolling() {
  addEventListener(
    "scroll",
    (e) => {
      const target = e.target instanceof Element ? e.target : document.scrollingElement;
      if (!target) return;
      target.classList.add("is-scrolling");
      clearTimeout(timers.get(target));
      timers.set(
        target,
        window.setTimeout(() => target.classList.remove("is-scrolling"), IDLE_MS),
      );
    },
    { capture: true, passive: true },
  );
}
