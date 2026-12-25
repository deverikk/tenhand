const KEY = "tenhand.session.split";

export interface SavedSplit {
  ids: [string, string];
  active: number;
}

/** What each side needs before the two become tabs. */
export const LEAST_WIDTH = 360;
export const GAP = 5;

export const isTooNarrow = (width: number) => width < LEAST_WIDTH * 2 + GAP;

/** Where the line between them may be, as a share of the width. */
export function shareAt(x: number, left: number, width: number): number {
  const least = Math.min(0.5, LEAST_WIDTH / width);
  return Math.min(1 - least, Math.max(least, (x - left) / width));
}

export function parseSplit(raw: string | null): SavedSplit | null {
  try {
    const { ids, active } = JSON.parse(raw ?? "null") ?? {};
    const two = Array.isArray(ids) && ids.length === 2 && ids.every((id) => typeof id === "string");
    return two && ids[0] !== ids[1] ? { ids: [ids[0], ids[1]], active: active === 0 ? 0 : 1 } : null;
  } catch {
    return null;
  }
}

export const loadSplit = () => parseSplit(localStorage.getItem(KEY));

export const saveSplit = (split: SavedSplit | null) =>
  split ? localStorage.setItem(KEY, JSON.stringify(split)) : localStorage.removeItem(KEY);
