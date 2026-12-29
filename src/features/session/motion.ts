import { copyInPlace, reducedMotion } from "../../ui/motion";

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

const SWAP_MS = 160;
const HOLD_MS = 400;

/** An answered prompt goes from brass to calm, says what you chose, and fades. */
export function leaveAnswered(prompt: HTMLElement, label: string, approved: boolean) {
  if (!prompt.isConnected || document.hidden) return;
  const { backgroundColor, borderColor } = getComputedStyle(prompt);
  const ghost = copyInPlace(prompt);
  ghost.classList.add("answered");
  const actions = ghost.querySelector<HTMLElement>(".permission-actions")!;
  const line = document.createElement("span");
  line.className = "permission-answer";
  line.textContent = label;
  if (approved) line.insertAdjacentHTML("afterbegin", '<svg viewBox="0 0 16 16"><path d="M3 8.5l3 3 7-7" /></svg>');
  actions.replaceChildren(line);
  ghost.animate([{ backgroundColor, borderColor }, {}], SWAP_MS);
  line.animate([{ opacity: 0 }, { opacity: 1 }], SWAP_MS);
  ghost
    .animate([{ opacity: 1 }, { opacity: 0 }], { delay: SWAP_MS + HOLD_MS, duration: 110, fill: "forwards" })
    .finished.finally(() => ghost.remove());
}
