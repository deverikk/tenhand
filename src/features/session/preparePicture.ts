import { invoke } from "@tauri-apps/api/core";
import { fitWithin, LARGEST_PICTURE, LONGEST_SIDE, pictureType, renamed } from "./attachments";

const QUALITIES = [0.9, 0.8, 0.65, 0.5];

export interface Prepared {
  name: string;
  content: Blob;
  width: number;
  height: number;
}

async function drawable(content: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(content);
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
    return image;
  } finally {
    URL.revokeObjectURL(url);
  }
}

const encoded = (canvas: OffscreenCanvas, type: string, quality?: number) => canvas.convertToBlob({ type, quality });

/** Makes a picture one Claude takes: a type it knows, and not larger than it looks at anyway. */
export async function preparePicture(name: string, content: Blob, onShrink: () => void): Promise<Prepared> {
  const type = pictureType(new Uint8Array(await content.slice(0, 16).arrayBuffer()));
  const image = await drawable(content);
  const { naturalWidth, naturalHeight } = image;
  const small = Math.max(naturalWidth, naturalHeight) <= LONGEST_SIDE && content.size <= LARGEST_PICTURE;
  if (type && small) return { name: renamed(name, type), content, width: naturalWidth, height: naturalHeight };

  onShrink();
  for (let longest = LONGEST_SIDE; ; longest = Math.round(longest * 0.7)) {
    const { width, height } = fitWithin(naturalWidth, naturalHeight, longest);
    const canvas = new OffscreenCanvas(width, height);
    canvas.getContext("2d")!.drawImage(image, 0, 0, width, height);
    if (type !== "jpg") {
      const exact = await encoded(canvas, "image/png");
      if (exact.size <= LARGEST_PICTURE) return { name: renamed(name, "png"), content: exact, width, height };
    }
    for (const quality of QUALITIES) {
      const packed = await encoded(canvas, "image/webp", quality);
      if (packed.size <= LARGEST_PICTURE) return { name: renamed(name, "webp"), content: packed, width, height };
    }
  }
}

const MOST_KEPT = 100;
const urls = new Map<string, Promise<string>>();

/** An address the page can show a saved picture from. Fails when the file is gone. */
export function pictureUrl(path: string): Promise<string> {
  const known = urls.get(path);
  if (known) return known;
  const url = invoke<ArrayBuffer>("read_picture", { path }).then((bytes) => URL.createObjectURL(new Blob([bytes])));
  urls.set(path, url);
  url.catch(() => urls.delete(path));
  if (urls.size > MOST_KEPT) {
    const [oldest, old] = urls.entries().next().value!;
    urls.delete(oldest);
    old.then(URL.revokeObjectURL, () => {});
  }
  return url;
}
