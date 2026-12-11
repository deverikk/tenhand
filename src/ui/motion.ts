import { onCleanup } from "solid-js";

export const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

// Solid drops a closed popup at once, so a copy plays its exit; portaled popups pass document.body.
export function exitOnClose(el: HTMLElement, host?: HTMLElement) {
  onCleanup(() => {
    if (!el.isConnected || document.hidden) return;
    const ghost = el.cloneNode(true) as HTMLElement;
    ghost.removeAttribute("id");
    ghost.setAttribute("aria-hidden", "true");
    ghost.inert = true;
    ghost.style.pointerEvents = "none";
    ghost.style.animation = "pop-out var(--dur-exit) var(--ease-in) forwards";
    if (host) host.append(ghost);
    else el.after(ghost);

    const from = [el, ...el.querySelectorAll<HTMLElement>("*")];
    const to = [ghost, ...ghost.querySelectorAll<HTMLElement>("*")];
    from.forEach((node, i) => {
      if (node.scrollTop) to[i].scrollTop = node.scrollTop;
    });

    const done = (e: AnimationEvent) => {
      if (e.target === ghost) ghost.remove();
    };
    ghost.addEventListener("animationend", done);
    ghost.addEventListener("animationcancel", done);
  });
}
