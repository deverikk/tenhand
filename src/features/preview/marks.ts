import { createSignal } from "solid-js";

export interface Point {
  x: number;
  y: number;
}

export type Mark =
  | { tool: "pen"; points: Point[] }
  | { tool: "arrow" | "box"; from: Point; to: Point }
  | { tool: "text"; at: Point; text: string };

export type DrawTool = Mark["tool"];

/** A still of the page, in its own pixels. */
export interface Still {
  picture: Blob;
  url: string;
  width: number;
  height: number;
  /** How many of its pixels make one on the screen. */
  sharpness: number;
}

const round = (value: number) => Math.round(value * 10) / 10;
const at = ({ x, y }: Point) => `${round(x)} ${round(y)}`;

/** A line through the points, or a dot when the pen didn't move. */
export const penPath = ([first, ...rest]: Point[]) =>
  `M${at(first)}${rest.length ? rest.map((point) => `L${at(point)}`).join("") : "l0.1 0"}`;

export function arrowPath(from: Point, to: Point, head: number): string {
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  const wing = (turn: number) => ({
    x: to.x - head * Math.cos(angle + turn),
    y: to.y - head * Math.sin(angle + turn),
  });
  return `M${at(from)}L${at(to)}M${at(wing(0.5))}L${at(to)}L${at(wing(-0.5))}`;
}

export const boxBetween = (from: Point, to: Point) => ({
  x: Math.min(from.x, to.x),
  y: Math.min(from.y, to.y),
  width: Math.abs(to.x - from.x),
  height: Math.abs(to.y - from.y),
});

/** An arrow, box or word that a slip of the hand left, too small to say anything. */
export function isSlip(mark: Mark, least: number): boolean {
  if (mark.tool === "pen") return false;
  if (mark.tool === "text") return !mark.text.trim();
  return Math.hypot(mark.to.x - mark.from.x, mark.to.y - mark.from.y) < least;
}

export const markedName = (count: number) => `Picture with ${count} ${count === 1 ? "mark" : "marks"}`;

/** The marks on one still. Kept with the preview, so looking at another session doesn't lose them. */
export function createDrawing(still: Still) {
  const [tool, setTool] = createSignal<DrawTool>("pen");
  const [marks, setMarks] = createSignal<Mark[]>([]);
  return {
    still,
    tool,
    setTool,
    marks,
    add: (mark: Mark) => void setMarks((all) => [...all, mark]),
    undo: () => void setMarks((all) => all.slice(0, -1)),
  };
}

export type Drawing = ReturnType<typeof createDrawing>;
