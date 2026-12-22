import type { Turn } from "./messages";
import type { ToolCall } from "./ToolCard";
import { formatSize } from "./worktrees";

/** A picture a tool returned, as it came: base64 data and its type. */
export interface Picture {
  type: string;
  data: string;
}

export interface PlacedPicture extends Picture {
  /** The step that returned it and its place there. */
  id: string;
  label: string;
}

const SHOWN = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/bmp", "image/avif"]);

export const canShow = (picture: Picture) => SHOWN.has(picture.type);

export const pictureUrl = (picture: Picture) => `data:${picture.type};base64,${picture.data}`;

export const pictureId = (tool: Pick<ToolCall, "id">, index: number) => `${tool.id}:${index}`;

export function pictureBytes(data: string): Uint8Array<ArrayBuffer> {
  const text = atob(data);
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return bytes;
}

export const extensionOf = (type: string) => {
  const name = type.split("/")[1]?.replace(/\W.*$/, "") || "bin";
  return name === "jpeg" ? "jpg" : name;
};

export function whyNotShown(picture: Picture): string {
  const size = formatSize(Math.floor((picture.data.length * 3) / 4));
  const reason = canShow(picture) ? "It may be damaged" : "It was a type Tenhand can't open";
  return `This picture can't be shown. ${reason} (${extensionOf(picture.type).toUpperCase()}, ${size}).`;
}

export interface PictureSize {
  width: number;
  height: number;
}

// Enough for the size in a JPEG that carries camera data and a thumbnail first.
const JPEG_HEADER_CHARS = 256 * 1024;
const HEADER_CHARS = 64;

function jpegSize(view: DataView): PictureSize | null {
  let at = 2;
  while (at + 9 < view.byteLength && view.getUint8(at) === 0xff) {
    const marker = view.getUint8(at + 1);
    const startsFrame = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (startsFrame) return { width: view.getUint16(at + 7), height: view.getUint16(at + 5) };
    at += 2 + view.getUint16(at + 2);
  }
  return null;
}

function webpSize(view: DataView): PictureSize | null {
  const kind = String.fromCharCode(...[12, 13, 14, 15].map((at) => view.getUint8(at)));
  const uint24 = (at: number) => view.getUint16(at, true) + (view.getUint8(at + 2) << 16);
  if (kind === "VP8X") return { width: uint24(24) + 1, height: uint24(27) + 1 };
  if (kind === "VP8 ") return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
  if (kind !== "VP8L") return null;
  const bits = view.getUint32(21, true);
  return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
}

/** Read from the picture's first bytes, so its place in the chat has the right height before it is drawn. */
export function pictureSize({ type, data }: Picture): PictureSize | null {
  try {
    const view = new DataView(
      pictureBytes(data.slice(0, type === "image/jpeg" ? JPEG_HEADER_CHARS : HEADER_CHARS)).buffer,
    );
    const size =
      type === "image/png"
        ? { width: view.getUint32(16), height: view.getUint32(20) }
        : type === "image/gif"
          ? { width: view.getUint16(6, true), height: view.getUint16(8, true) }
          : type === "image/jpeg"
            ? jpegSize(view)
            : type === "image/webp"
              ? webpSize(view)
              : null;
    return size && size.width > 0 && size.height > 0 ? size : null;
  } catch {
    return null;
  }
}

/** Every picture in the session that can be shown, in the order the steps returned them. */
export const picturesIn = (turns: Turn[], labelOf: (tool: ToolCall) => string): PlacedPicture[] =>
  turns.flatMap((turn) =>
    turn.items.flatMap((item) =>
      item.kind === "tool" && item.pictures
        ? item.pictures.flatMap((picture, index) =>
            canShow(picture)
              ? [{ type: picture.type, data: picture.data, id: pictureId(item, index), label: labelOf(item) }]
              : [],
          )
        : [],
    ),
  );
