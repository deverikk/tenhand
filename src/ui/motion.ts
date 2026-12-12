import { onCleanup } from "solid-js";

export const reducedMotion = () => document.documentElement.dataset.motion === "reduce";

const ENTRANCE_MS = 600;

// Rows remount whenever their data refreshes, so an entrance plays only for a key's first moments on screen.
export function createEntrances() {
  const seen = new Map<string, number>();
  return {
    fresh(key: string) {
      const now = performance.now();
      const at = seen.get(key);
      if (at === undefined) seen.set(key, now);
      return now - (at ?? now) < ENTRANCE_MS;
    },
    seed(keys: Iterable<string>) {
      for (const key of keys) if (!seen.has(key)) seen.set(key, -Infinity);
    },
  };
}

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
