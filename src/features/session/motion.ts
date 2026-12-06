const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

// The element unmounts right after, so a fixed copy fades out in its place.
export function fadeOutCopy(el: HTMLElement | undefined) {
  if (!el?.isConnected || reducedMotion()) return;
  const { left, top, width } = el.getBoundingClientRect();
  const ghost = el.cloneNode(true) as HTMLElement;
  Object.assign(ghost.style, {
    position: "fixed",
    left: `${left}px`,
    top: `${top}px`,
    width: `${width}px`,
    margin: "0",
    pointerEvents: "none",
  });
  ghost.setAttribute("aria-hidden", "true");
  document.body.append(ghost);
  ghost
    .animate([{ opacity: 1 }, { opacity: 0, transform: "translateY(-8px)" }], {
      duration: 220,
      easing: "ease-out",
      fill: "forwards",
    })
    .finished.finally(() => ghost.remove());
}

export function slideFrom(el: HTMLElement | undefined, fromTop: number | undefined) {
  if (!el || fromTop === undefined || reducedMotion()) return;
  const offset = fromTop - el.getBoundingClientRect().top;
  if (!offset) return;
  el.animate([{ transform: `translateY(${offset}px)` }, { transform: "none" }], {
    duration: 420,
    easing: "cubic-bezier(0.2, 0, 0, 1)",
  });
}
