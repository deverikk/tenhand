import { invoke } from "@tauri-apps/api/core";
import { executeCommand } from "../../core";
import { createDrawing, markedName, type Drawing } from "./marks";
import { takePicture } from "./page";
import type { SessionPreview } from "./previews";

const report = (error: unknown) => console.error("[preview] could not draw on the page", error);

const dataUrl = (picture: Blob) =>
  new Promise<string>((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done(reader.result as string);
    reader.onerror = () => fail(reader.error);
    reader.readAsDataURL(picture);
  });

/** Holds the page still, so the user can draw on it. */
export async function startDrawing(sessionId: string, preview: SessionPreview) {
  preview.stopPick();
  try {
    const picture = await takePicture(sessionId);
    const { width, height } = await createImageBitmap(picture);
    preview.setDrawing(
      createDrawing({ picture, url: await dataUrl(picture), width, height, sharpness: devicePixelRatio }),
    );
    await invoke("focus_preview", { id: null });
  } catch (error) {
    report(error);
  }
}

/** Puts the picture in the message box twice: as it was, and with the marks. */
export async function sendDrawing(sessionId: string, preview: SessionPreview, drawing: Drawing, sheet: SVGSVGElement) {
  try {
    const marked = await paint(sheet, drawing.still);
    await executeCommand("session.attachParts", {
      sessionId,
      parts: [
        { name: "Picture", about: "", picture: drawing.still.picture },
        { name: markedName(drawing.marks().length), about: "", picture: marked },
      ],
    });
    preview.setDrawing(null);
  } catch (error) {
    report(error);
  }
}

async function paint(sheet: SVGSVGElement, { width, height }: { width: number; height: number }) {
  const copy = sheet.cloneNode(true) as SVGSVGElement;
  copy.setAttribute("width", String(width));
  copy.setAttribute("height", String(height));
  copy.removeAttribute("style");
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(copy)], { type: "image/svg+xml" }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = new OffscreenCanvas(width, height);
    canvas.getContext("2d")!.drawImage(image, 0, 0, width, height);
    return await canvas.convertToBlob({ type: "image/png" });
  } finally {
    URL.revokeObjectURL(url);
  }
}
