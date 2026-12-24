import { formatSize } from "./worktrees";

export type PictureMode = "side" | "slider" | "overlay";

export const isPictureMode = (value: unknown): value is PictureMode =>
  value === "side" || value === "slider" || value === "overlay";

const TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  bmp: "image/bmp",
  ico: "image/x-icon",
  avif: "image/avif",
  svg: "image/svg+xml",
};

const extension = (path: string) => /\.([^./]+)$/.exec(path)?.[1].toLowerCase() ?? "";

/** What the window can draw; other pictures only get a note. */
export const pictureType = (path: string): string | undefined => TYPES[extension(path)];

/** An SVG is a picture and also text, so its lines can be compared too. */
export const isDrawnFromText = (path: string) => extension(path) === "svg";

export interface PictureSize {
  width: number;
  height: number;
  bytes: number;
}

// An SVG without a size of its own reports none.
const across = ({ width, height }: PictureSize) => (width && height ? `${width} × ${height}` : "");
const full = (size: PictureSize) => [across(size), formatSize(size.bytes)].filter(Boolean).join(" · ");

export function pictureText(before: PictureSize | null, after: PictureSize | null): string {
  if (!before) return after ? `New picture, ${full(after)}` : "";
  if (!after) return `Deleted, was ${full(before)}`;
  if (across(before) !== across(after)) return `${full(after)}, was ${full(before)}`;
  return before.bytes === after.bytes ? full(after) : `${full(after)}, was ${formatSize(before.bytes)}`;
}

/** Room for both pictures lined up at the top left, and how much of it each one takes. */
export function sharedFrame(before: PictureSize, after: PictureSize) {
  const width = Math.max(before.width, after.width, 1);
  const height = Math.max(before.height, after.height, 1);
  const share = (size: PictureSize) => `${((size.width || width) / width) * 100}%`;
  return { width, height, before: share(before), after: share(after) };
}
