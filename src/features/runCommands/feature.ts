import { createEffect, createRoot, createSignal, onCleanup } from "solid-js";
import { commands, executeCommand, ownWindow, type Feature } from "../../core";
import { currentProject } from "../session";
import type { SessionPlace } from "../session/feature";
import { answerCommand } from "./answer";
import { CommandsSection } from "./CommandsSection";
import { commandStore } from "./commandStore";
import { lineText, runTitle } from "./commandText";
import { openDialog } from "./dialogs";
import { PlayIcon } from "./icons";
import { RunDialogs } from "./RunDialogs";
import { startCommand, stopForArchive } from "./runs";

export const runCommandsFeature: Feature = {
  id: "runCommands",
  activate(ctx) {
    ctx.registerOverlay({ id: "runCommands.dialogs", component: RunDialogs });

    ctx.registerCommand({
      id: "runCommands.running",
      title: "Show running commands",
      description: "Every saved command that runs now, over all projects",
      category: "Session",
      palette: true,
      icon: PlayIcon,
      run: () => void openDialog({ kind: "running" }),
    });

    ctx.registerSettingsSection({
      id: "commands",
      title: "Commands",
      description: "What this project runs again and again. Start runs the first one.",
      icon: PlayIcon,
      order: 27,
      keywords: ["run", "start", "dev server", "script", "npm", "project", "setup", "checks"],
      component: CommandsSection,
    });

    ctx.track(ctx.events.on("session.archived", ({ payload: { sessionIds } }) => stopForArchive(sessionIds)));
    ctx.track(
      ctx.events.on("sidecar.event", ({ payload: event }) => {
        if (event.type === "command.requested" && !ownWindow) void answerCommand(event.payload);
      }),
    );

    createRoot((dispose) => {
      ctx.track({ dispose });
      const [viewing, setViewing] = createSignal<string | null>(null);
      ctx.track(ctx.events.on("session.viewed", ({ payload: { sessionId } }) => setViewing(sessionId)));

      createEffect(() => {
        const folder = currentProject.folder();
        if (folder) void commandStore.look(folder);
      });
      createEffect(() => {
        for (const command of commandStore.of(currentProject.folder())) {
          const registered = commands.register({
            id: `runCommands.run:${command.name}`,
            title: runTitle(command.name),
            description: lineText(command),
            category: "Session",
            palette: true,
            icon: PlayIcon,
            enabled: () => !!viewing(),
            async run() {
              const place = await executeCommand<SessionPlace | null>("session.place");
              if (place) await startCommand(place, command.name);
            },
          });
          onCleanup(() => registered.dispose());
        }
      });
    });
  },
};
