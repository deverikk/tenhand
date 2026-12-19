import { openUrl } from "@tauri-apps/plugin-opener";
import { activePage, commands, executeCommand, toDisposable, workspace, type Feature } from "../../core";
import { retheme } from "./terminals";
import { shownTerminal, TerminalIcon, TerminalPane } from "./TerminalPane";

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

    const themes = new MutationObserver(retheme);
    themes.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    ctx.track(toDisposable(() => themes.disconnect()));
  },
};
