const EDGE = 8;
const GAP = 6;

/** Puts a popover under its anchor, or above it where there's no room, inside the window. */
export function placeBelow(popover: HTMLElement, anchor: HTMLElement) {
  const box = anchor.getBoundingClientRect();
  const own = popover.getBoundingClientRect();
  popover.style.left = `${Math.max(EDGE, Math.min(box.left, innerWidth - own.width - EDGE))}px`;
  const below = box.bottom + GAP;
  const fits = below + own.height <= innerHeight - EDGE;
  popover.style.top = `${fits ? below : Math.max(EDGE, box.top - own.height - GAP)}px`;
}
