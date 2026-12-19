import { activePage, executeCommand, workspace, type Feature } from "../../core";
import type { SessionPlace } from "../session/feature";
import { PreviewIcon, PreviewPane } from "./PreviewPane";
import { want } from "./previews";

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
  },
};
