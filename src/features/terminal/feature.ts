import { activePage, toDisposable, workspace, type Feature } from "../../core";
import { retheme } from "./terminals";
import { shownTerminal, TerminalIcon, TerminalPane } from "./TerminalPane";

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

    const themes = new MutationObserver(retheme);
    themes.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    ctx.track(toDisposable(() => themes.disconnect()));
  },
};
