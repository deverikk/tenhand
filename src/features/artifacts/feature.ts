import { activePage, executeCommand, workspace, type Feature } from "../../core";
import type { SessionPlace } from "../session/feature";
import { ArtifactIcon, ArtifactPane } from "./ArtifactPane";
import { watchFolder } from "./artifacts";

export const artifactsFeature: Feature = {
  id: "artifacts",
  activate(ctx) {
    ctx.registerPane({
      id: "artifacts",
      title: "Artifacts",
      icon: ArtifactIcon,
      component: ArtifactPane,
      place: "right",
    });

    ctx.registerCommand({
      id: "artifacts.show",
      title: "Show artifacts",
      description: "Pages, pictures and documents Claude made for this session",
      category: "Session",
      palette: true,
      run() {
        activePage.showWorkspace();
        workspace.open("artifacts");
      },
    });

    // A new file in the session's .artifacts folder brings the pane up, without taking focus.
    let watching: { cwd: string; stop(): void } | null = null;
    const follow = async () => {
      const place = await executeCommand<SessionPlace | null>("session.place").catch(() => null);
      const cwd = place?.cwd ?? null;
      if (watching?.cwd === cwd) return;
      watching?.stop();
      watching = cwd
        ? { cwd, stop: watchFolder(cwd, () => workspace.isOpen("artifacts") || workspace.open("artifacts")) }
        : null;
    };
    void follow();
    ctx.track(ctx.events.on("session.viewed", () => void follow()));
    ctx.track({ dispose: () => watching?.stop() });
  },
};
