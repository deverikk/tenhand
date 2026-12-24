import { invoke } from "@tauri-apps/api/core";
import { executeCommand } from "../../core";
import { cover } from "../session/terminalLines";
import type { PagePart } from "../session/composerDraft";
import { evaluate, takePicture } from "./page";
import pickPage from "./pickPage.js?raw";
import { cropFor, partName, partPlace, partText, readPicked, type Picked } from "./picked";
import type { SessionPreview } from "./previews";

const report = (error: unknown) => console.error("[preview] could not pick a part of the page", error);

/** Lets the user click a part of the page, which then goes in the session's message box. */
export function pick(sessionId: string, preview: SessionPreview) {
  const begin = () => evaluate(sessionId, pickPage);
  preview.startPick({
    begin: () => void begin().catch(report),
    end: () => void evaluate(sessionId, "window.__tenhandPicking?.stop()").catch(report),
    picked(payload) {
      const picked = readPicked(payload);
      if (picked) void attach(sessionId, preview.url() ?? "", picked).catch(report);
      else executeCommand("session.focusMessage").catch(report);
    },
  });
  invoke("focus_preview", { id: sessionId }).catch(report);
}

async function attach(sessionId: string, url: string, picked: Picked) {
  const page = await takePicture(sessionId)
    .then(createImageBitmap)
    .catch(() => null);
  const parts = await Promise.all(
    picked.parts.map(async (part): Promise<PagePart> => {
      const crop = page && cropFor(part.box, picked.viewport, page);
      return {
        name: partName(part),
        about: partPlace(part) || "From the preview",
        text: cover(partText(url, part)),
        picture: crop ? await cut(page, crop) : undefined,
      };
    }),
  );
  page?.close();
  await executeCommand("session.attachParts", { sessionId, parts });
}

function cut(page: ImageBitmap, { x, y, width, height }: { x: number; y: number; width: number; height: number }) {
  const canvas = new OffscreenCanvas(width, height);
  canvas.getContext("2d")!.drawImage(page, x, y, width, height, 0, 0, width, height);
  return canvas.convertToBlob({ type: "image/png" });
}
