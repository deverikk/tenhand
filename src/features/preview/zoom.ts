import { cropFor, type Box } from "./picked";

const LONGEST_SIDE = 1200;
const MOST_TIMES = 4;

/** Cuts a part of the view out of a picture of it and makes it larger, both PNGs as base64. Null when it isn't in view. */
export async function enlarge(
  picture: string,
  box: Box,
  view: { width: number; height: number },
): Promise<string | null> {
  const bytes = Uint8Array.from(atob(picture), (char) => char.charCodeAt(0));
  const image = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
  const part = cropFor(box, view, image);
  if (!part) return null;
  const times = Math.min(MOST_TIMES, Math.max(1, LONGEST_SIDE / Math.max(part.width, part.height)));
  const canvas = new OffscreenCanvas(Math.round(part.width * times), Math.round(part.height * times));
  const context = canvas.getContext("2d")!;
  context.imageSmoothingQuality = "high";
  context.drawImage(image, part.x, part.y, part.width, part.height, 0, 0, canvas.width, canvas.height);
  image.close();
  const url = await new Promise<string>((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done(reader.result as string);
    reader.onerror = () => fail(reader.error);
    void canvas.convertToBlob({ type: "image/png" }).then((blob) => reader.readAsDataURL(blob), fail);
  });
  return url.slice(url.indexOf(",") + 1);
}
