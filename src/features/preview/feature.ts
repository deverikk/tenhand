import { createEffect, createRoot, on, onCleanup } from "solid-js";
import { activePage, executeCommand, workspace, type Feature } from "../../core";
import type { SessionPlace } from "../session/feature";
import { EDIT_TOOLS } from "../session/turnFiles";
import { PreviewIcon, PreviewPane } from "./PreviewPane";
import { answerRequest } from "./agent";
import { reloadAfter } from "./reload";
import { driving } from "./driving";
import { closeAllPreviews, closePreview, handBack, problemsOf, want } from "./previews";

const CLOSE_GRACE_MS = 1000;

export const previewFeature: Feature = {
  id: "preview",
  activate(ctx) {
    ctx.registerPane({
      id: "preview",
      title: "Preview",
      icon: PreviewIcon,
      component: PreviewPane,
      place: "right",
    });

    ctx.registerCommand({
      id: "preview.open",
      title: "Show the preview",
      description: "Shows the session's dev server, or an address you give it",
      category: "Session",
      palette: true,
      async run(args?: { url?: string }) {
        const place = await executeCommand<SessionPlace | null>("session.place");
        if (place && args?.url) want(place.sessionId, args.url);
        activePage.showWorkspace();
        workspace.open("preview");
      },
    });

    ctx.track(
      ctx.events.on("sidecar.event", ({ payload: event }) => {
        if (event.type === "preview.requested") void answerRequest(event.payload);
        // The user's next message hands the preview back to Claude.
        else if (event.type === "session.started") {
          handBack(event.payload.sessionId);
          problemsOf(event.payload.sessionId)?.turnStarted();
        } else if (event.type === "session.ended") {
          problemsOf(event.payload.sessionId)?.turnEnded();
          reloadAfter.ended(event.payload.sessionId);
          driving.turnEnded(event.payload.sessionId);
          // Nothing else frees one that Claude used while the pane was closed.
          if (!workspace.isOpen("preview")) closePreview(event.payload.sessionId);
        } else if (event.type === "session.message") {
          const { sessionId, message } = event.payload;
          reloadAfter.message(sessionId, message);
          if (message.type !== "assistant") return;
          const edits = message.message.content.some((part) => part.type === "tool_use" && EDIT_TOOLS.has(part.name));
          if (edits) problemsOf(sessionId)?.edited();
        }
      }),
    );

    // Closing the pane frees the webviews. The wait lets a layout being swapped in reopen it.
    createRoot((dispose) => {
      ctx.track({ dispose });
      createEffect(
        on(
          () => workspace.isOpen("preview"),
          (open) => {
            if (open) return;
            const later = setTimeout(() => !workspace.isOpen("preview") && closeAllPreviews(), CLOSE_GRACE_MS);
            onCleanup(() => clearTimeout(later));
          },
          { defer: true },
        ),
      );
    });
  },
};
