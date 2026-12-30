import { storedSettings } from "../../core";
import { EDIT_TOOLS } from "../session/turnFiles";
import { evaluate, waitFor } from "./page";
import { driving } from "./driving";
import { openedPreview } from "./previews";
import { createEditWatch, createReloader, PAGE_NOW, parsePreviewSettings, scrollBack, type PageNow } from "./reloading";

export const previewSettings = storedSettings("tenhand.preview", parsePreviewSettings);

const LOAD_MS = 20_000;

function stateOf(sessionId: string) {
  const preview = openedPreview(sessionId);
  if (previewSettings.value().reload === "off") return "gone";
  // An address nothing answers at is tried again anyway.
  if (!preview || preview.failed() || preview.blocked()) return "gone";
  const busy = driving.of(sessionId) !== null || preview.loading() || preview.picking() || preview.drawing();
  return preview.onScreen() && !busy ? "ready" : "wait";
}

function watch(sessionId: string) {
  const reloader = createReloader({
    state: () => stateOf(sessionId),
    look: () => evaluate<PageNow>(sessionId, PAGE_NOW),
    reload({ x, y }) {
      const preview = openedPreview(sessionId);
      preview?.act("reload");
      if (!preview || y < 1) return;
      void waitFor(() => !preview.loading(), LOAD_MS)
        .then((loaded) => loaded && evaluate(sessionId, scrollBack(x, y)))
        .catch((error) => console.error("[preview] could not go back to where the page was", error));
    },
  });
  const ask = (when: "edit" | "reply") => {
    if (previewSettings.value().reload === when && openedPreview(sessionId)) reloader.ask();
  };
  return createEditWatch(
    EDIT_TOOLS,
    () => ask("edit"),
    () => ask("reply"),
  );
}

const watches = new Map<string, ReturnType<typeof watch>>();

/** Loads a session's preview again after Claude's edits, when the user wants that. */
export const reloadAfter = {
  message(sessionId: string, message: { type: string; message?: unknown }) {
    let own = watches.get(sessionId);
    if (!own) watches.set(sessionId, (own = watch(sessionId)));
    own.message(message);
  },
  ended(sessionId: string) {
    watches.get(sessionId)?.ended();
    watches.delete(sessionId);
  },
};
