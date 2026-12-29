export const ROW_HEIGHT = 30;
/** Browsers stop drawing elements somewhat taller than this. */
const TALLEST = 15_000_000;
const EXTRA = 10;

export interface Window {
  /** The height to scroll through. */
  height: number;
  first: number;
  last: number;
  /** Where the first drawn row goes. */
  top: number;
  /** The rows in view, for the line under the table. */
  seen: [number, number];
}

/** Which rows to draw. With more rows than an element can be tall, the scrollbar stands for a part of them. */
export function windowOf(rows: number, scrollTop: number, viewport: number): Window {
  const full = rows * ROW_HEIGHT;
  const height = Math.min(full, TALLEST);
  const room = Math.max(1, height - viewport);
  const at = height === full ? scrollTop : (Math.min(scrollTop, room) / room) * (full - viewport);
  const first = Math.max(0, Math.floor(at / ROW_HEIGHT) - EXTRA);
  const last = Math.min(rows, Math.ceil((at + viewport) / ROW_HEIGHT) + EXTRA);
  const seen: [number, number] = [
    Math.min(rows, Math.floor(at / ROW_HEIGHT) + 1),
    Math.min(rows, Math.max(1, Math.floor((at + viewport) / ROW_HEIGHT))),
  ];
  return { height, first, last, top: scrollTop - at + first * ROW_HEIGHT, seen };
}

/** Where to scroll to have a row in view, or null when it is. */
export function scrollFor(rows: number, row: number, scrollTop: number, viewport: number): number | null {
  const full = rows * ROW_HEIGHT;
  const height = Math.min(full, TALLEST);
  const room = Math.max(1, height - viewport);
  const scale = height === full ? 1 : room / (full - viewport);
  const at = scrollTop / scale;
  if (row * ROW_HEIGHT < at) return row * ROW_HEIGHT * scale;
  if ((row + 1) * ROW_HEIGHT > at + viewport) return ((row + 1) * ROW_HEIGHT - viewport) * scale;
  return null;
}
