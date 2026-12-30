import { openUrl } from "@tauri-apps/plugin-opener";
import {
  activePage,
  commands,
  executeCommand,
  fixedShortcuts,
  ownWindow,
  toDisposable,
  workspace,
  type Feature,
} from "../../core";
import type { SessionSummary } from "../session";
import type { SessionPlace } from "../session/feature";
import { PlusIcon, ShellIcon, TerminalIcon } from "./icons";
import { terminalTabs } from "./tabStore";
import { answerTerminal } from "./answer";
import { filledIn, readable } from "./readable";
import { closeSession, openTab, retheme } from "./terminals";
import { shownTerminal, TerminalPane } from "./TerminalPane";
import { TerminalSection } from "./TerminalSection";

declare module "../../core" {
  interface EventMap {
    // A local address printed by a terminal that is not on screen.
    "terminal.address": { sessionId: string; url: string; branch: string | null };
  }
}

export const terminalFeature: Feature = {
  id: "terminal",
  activate(ctx) {
    ctx.registerPane({
      id: "terminal",
      title: "Terminal",
      icon: TerminalIcon,
      component: TerminalPane,
      place: "bottom",
      movable: true,
    });

    ctx.registerCommand({
      id: "terminal.toggle",
      title: "Show or hide the terminal",
      description: "Opens a shell in the session's folder, or hides it again",
      category: "Session",
      keybinding: "Ctrl+`",
      palette: true,
      run() {
        const terminal = shownTerminal();
        if (terminal && workspace.isOpen("terminal") && terminal.element.contains(document.activeElement)) {
          workspace.close("terminal");
          return;
        }
        activePage.showWorkspace();
        workspace.open("terminal");
        requestAnimationFrame(() => shownTerminal()?.focus());
      },
    });

    ctx.registerCommand({
      id: "terminal.new",
      title: "New terminal",
      description: "Opens another shell in the session's folder",
      category: "Session",
      // What Shift makes of the key beside the 1.
      keybinding: "Ctrl+Shift+~",
      palette: true,
      icon: PlusIcon,
      async run() {
        const place = await executeCommand<SessionPlace | null>("session.place");
        if (!place) return;
        openTab(place);
        activePage.showWorkspace();
        workspace.open("terminal");
        requestAnimationFrame(() => shownTerminal()?.focus());
      },
    });

    ctx.registerCommand({
      id: "terminal.openPreview",
      title: "Open preview",
      description: "Shows a local address from the terminal",
      category: "Session",
      async run({ url }: { url: string }) {
        // The browser stands in until a preview pane registers itself.
        if (commands.get("preview.open")) await executeCommand("preview.open", { url });
        else await openUrl(url);
      },
    });

    ctx.registerCommand({
      id: "terminal.closeSession",
      title: "Close a session's terminals",
      category: "Session",
      run: ({ sessionId }: { sessionId: string }) => closeSession(sessionId),
    });

    ctx.track(
      fixedShortcuts.register({
        id: "terminal.send",
        title: "Put the text selected in a terminal in the message box",
        category: "Session",
        bindings: ["Ctrl+Shift+Enter"],
      }),
    );

    ctx.registerSettingsSection({
      id: "terminal",
      title: "Terminal",
      description: "Claude's own commands don't change with this.",
      icon: ShellIcon,
      order: 25,
      keywords: ["shell", "powershell", "git bash", "cmd", "command prompt", "wsl", "linux", "text size", "font size"],
      component: TerminalSection,
    });

    ctx.track(ctx.events.on("session.deleted", ({ payload: { sessionId } }) => closeSession(sessionId)));
    ctx.track(
      ctx.events.on("app.ready", () => {
        if (ownWindow) return;
        executeCommand<SessionSummary[]>("session.list")
          .then((sessions) => terminalTabs.prune(sessions.map(({ id }) => id)))
          .catch((error) => console.error("[terminal] could not tidy the saved tabs", error));
      }),
    );

    if (!ownWindow) {
      readable.clear();
      filledIn.clear();
      ctx.track(
        ctx.events.on("sidecar.event", ({ payload: event }) => {
          if (event.type === "terminal.requested") void answerTerminal(event.payload);
        }),
      );
    }

    const themes = new MutationObserver(retheme);
    themes.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    ctx.track(toDisposable(() => themes.disconnect()));
  },
};
