import { createComputed, createEffect, createSignal, on, onCleanup } from "solid-js";

export const reducedMotion = () => document.documentElement.dataset.motion === "reduce";

const ENTRANCE_MS = 600;
const STAGGER_MS = 40;
const STAGGERED = 6;
const DROP_MS = 1000;
// Script animations can't read the --dur-settle and --ease-settle tokens.
const SETTLE = { duration: 280, easing: "cubic-bezier(0.32, 0.72, 0, 1)" };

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

/** Spreads out rows that appear together; a row that remounts picks up where it was. */
export function createStagger(length: number) {
  const starts = new Map<string, number>();
  let next = 0;
  return (key: string) => {
    const now = performance.now();
    let start = starts.get(key);
    if (start === undefined) {
      start = Math.min(Math.max(now, next), now + STAGGER_MS * (STAGGERED - 1));
      next = start + STAGGER_MS;
      starts.set(key, start);
    }
    return now - start < length ? Math.round(start - now) : null;
  };
}

function copyOf(el: HTMLElement) {
  const ghost = el.cloneNode(true) as HTMLElement;
  ghost.removeAttribute("id");
  ghost.setAttribute("aria-hidden", "true");
  ghost.inert = true;
  ghost.style.pointerEvents = "none";
  return ghost;
}

function keepScroll(el: HTMLElement, ghost: HTMLElement) {
  const from = [el, ...el.querySelectorAll<HTMLElement>("*")];
  const to = [ghost, ...ghost.querySelectorAll<HTMLElement>("*")];
  from.forEach((node, i) => {
    if (node.scrollTop) to[i].scrollTop = node.scrollTop;
  });
}

function removeAfter(ghost: HTMLElement, animated: Element | null = ghost) {
  const done = (e: AnimationEvent) => {
    if (e.target === animated) ghost.remove();
  };
  ghost.addEventListener("animationend", done);
  ghost.addEventListener("animationcancel", done);
}

/** A copy that stays exactly where the element is, above the page, whatever happens to the element. */
export function copyInPlace(el: HTMLElement, box = el.getBoundingClientRect()) {
  const ghost = copyOf(el);
  Object.assign(ghost.style, {
    position: "fixed",
    left: `${box.left}px`,
    top: `${box.top}px`,
    width: `${el.offsetWidth}px`,
    height: `${el.offsetHeight}px`,
    margin: "0",
    boxSizing: "border-box",
    zIndex: "50",
  });
  document.body.append(ghost);
  keepScroll(el, ghost);
  return ghost;
}

// Solid drops a closed popup at once, so a copy plays its exit; portaled popups pass document.body.
export function exitOnClose(el: HTMLElement, host?: HTMLElement) {
  onCleanup(() => {
    if (!el.isConnected || document.hidden) return;
    const ghost = copyOf(el);
    ghost.style.animation = "pop-out var(--dur-exit) var(--ease-in) forwards";
    if (host) host.append(ghost);
    else el.after(ghost);
    keepScroll(el, ghost);
    removeAfter(ghost);
  });
}

/** For a dialog's confirm-layer: the dialog sinks and its scrim fades. */
export function exitDialog(layer: HTMLElement) {
  onCleanup(() => {
    if (!layer.isConnected || document.hidden || reducedMotion()) return;
    const ghost = copyOf(layer);
    ghost.classList.add("leaving");
    ghost.querySelector("[aria-modal]")?.removeAttribute("aria-modal");
    document.body.append(ghost);
    keepScroll(layer, ghost);
    removeAfter(ghost, ghost.querySelector(".confirm-scrim"));
  });
}

/** Leaves from its own place, so the rest of its list can close the gap meanwhile. */
export function exitInPlace(el: HTMLElement, animation: string) {
  onCleanup(() => {
    if (!el.isConnected || document.hidden) return;
    const ghost = copyInPlace(el);
    ghost.style.animation = animation;
    removeAfter(ghost);
  });
}

interface Spot {
  box: DOMRect;
  group?: string;
  inView: boolean;
}

/** Slides items from where they were to where a change of `order` puts them. */
export function createGlide(options: {
  host(): HTMLElement | undefined;
  /** The data attribute that names an item, without "data-". */
  item: string;
  order(): unknown;
  /** Items that change group cross over everything between, since their lists would clip them. */
  groupOf?(el: HTMLElement): string | undefined;
}) {
  const [crossing, setCrossing] = createSignal<ReadonlySet<string>>(new Set());
  const ghosts = new Map<string, HTMLElement>();
  const slides = new WeakMap<HTMLElement, Animation>();
  const drops = new Map<string, { box: DOMRect; at: number }>();
  let before = new Map<string, Spot>();

  const items = () =>
    [...(options.host()?.querySelectorAll<HTMLElement>(`[data-${options.item}]`) ?? [])].map(
      (el) => [el.dataset[options.item]!, el] as const,
    );
  const spotOf = (el: HTMLElement, box = el.getBoundingClientRect()): Spot => {
    const list = el.parentElement!.getBoundingClientRect();
    const middle = box.top + box.height / 2;
    return { box, group: options.groupOf?.(el), inView: middle >= list.top && middle <= list.bottom };
  };
  const land = (key: string) => {
    ghosts.get(key)?.remove();
    if (ghosts.delete(key)) setCrossing(new Set(ghosts.keys()));
  };

  const cross = (key: string, el: HTMLElement, from: DOMRect, { box, inView }: Spot) => {
    // Below the part of a long list you see, it heads for the edge and fades there.
    const list = el.parentElement!.getBoundingClientRect();
    const top = inView ? box.top : box.top < list.top ? list.top : list.bottom - box.height;
    const to = new DOMRect(box.left, top, box.width, box.height);
    const ghost = copyInPlace(el, to);
    ghost.style.opacity = "1";
    ghosts.set(key, ghost);
    setCrossing(new Set(ghosts.keys()));
    ghost
      .animate(
        [
          { translate: `${from.left - to.left}px ${from.top - to.top}px`, opacity: 1 },
          { opacity: 1, offset: 0.8 },
          { translate: "0 0", opacity: inView ? 1 : 0 },
        ],
        SETTLE,
      )
      .finished.then(
        () => ghosts.get(key) === ghost && land(key),
        () => {},
      );
  };

  // Runs before the list is redrawn, and the effect below runs after.
  createComputed(
    on(
      options.order,
      () => {
        const still = document.hidden || reducedMotion();
        before = new Map(
          still ? [] : items().map(([key, el]) => [key, spotOf(el, ghosts.get(key)?.getBoundingClientRect())]),
        );
      },
      { defer: true },
    ),
  );

  createEffect(
    on(
      options.order,
      () => {
        if (!before.size) return;
        const moved = items().map(([key, el]) => {
          land(key);
          slides.get(el)?.cancel();
          return { key, el, now: spotOf(el) };
        });
        for (const { key, el, now } of moved) {
          const was = before.get(key);
          const drop = drops.get(key);
          drops.delete(key);
          const dropped = drop && performance.now() - drop.at < DROP_MS ? drop.box : undefined;
          if (!was) continue;
          const from = dropped ?? was.box;
          const x = from.left - now.box.left;
          const y = from.top - now.box.top;
          if (Math.abs(x) < 1 && Math.abs(y) < 1) continue;
          if (dropped || was.group !== now.group) {
            if (dropped || was.inView) cross(key, el, from, now);
          } else slides.set(el, el.animate([{ translate: `${x}px ${y}px` }, { translate: "0 0" }], SETTLE));
        }
        before = new Map();
      },
      { defer: true },
    ),
  );

  onCleanup(() => ghosts.forEach((ghost) => ghost.remove()));

  return {
    /** Items shown by a copy on its way; the item itself stays unseen until it lands. */
    crossing,
    /** The item was let go here, so its next move starts from this spot. */
    dropped: (key: string, box: DOMRect) => drops.set(key, { box, at: performance.now() }),
  };
}
