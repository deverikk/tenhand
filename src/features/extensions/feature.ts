import { createEffect, createRoot, on } from "solid-js";
import { activePage, ownWindow, setPaneKeeper, toDisposable, type Feature } from "../../core";
import { currentProject } from "../session";
import { projectNow } from "./calls";
import { paneOf } from "./extensions";
import { ExtensionDialog } from "./ExtensionDialog";
import { KeptPlace } from "./ExtensionPane";
import { ExtensionsPage } from "./ExtensionsPage";
import { extensionStore as store } from "./extensionStore";
import { ExtensionsIcon } from "./icons";
import { MainScripts } from "./MainScripts";
import { followMessageBox, MessageBoxDrawings } from "./MessageBoxDrawings";
import { syncFileIcons } from "./fileIcons";
import { instanceOf, showExtension, sync, tellAbout } from "./running";
import { syncThemes } from "./themes";
import type { NoticeCommand } from "../notifications/notice";

interface OwnNotice {
  title: string;
  body: string;
  open: NoticeCommand;
}

export const extensionsFeature: Feature = {
  id: "extensions",
  activate(ctx) {
    if (ownWindow) return;
    let returnTo: string | null = null;
    const shown = () => activePage.get() === "extensions";
    const open = () => {
      if (shown()) return;
      returnTo = activePage.get();
      activePage.set("extensions");
    };
    ctx.registerCommand({
      id: "extensions.open",
      title: "Show extensions",
      description: "Add panes, commands and more to Tenhand, or build your own",
      category: "Extensions",
      palette: true,
      icon: ExtensionsIcon,
      run: open,
    });
    ctx.registerCommand({
      id: "extensions.show",
      title: "Show one extension",
      category: "Extensions",
      run: ({ id }: { id: string }) => showExtension(id),
    });
    ctx.registerCommand({
      id: "extensions.run",
      title: "Run a command of an extension",
      category: "Extensions",
      run({ id, command, args }: { id: string; command: string; args?: unknown }) {
        const instance = instanceOf(id);
        if (!instance) return showExtension(id);
        instance.touch();
        instance.run(command, args);
      },
    });
    ctx.registerCommand({
      id: "extensions.notify",
      title: "Show a notification from an extension",
      category: "Extensions",
      run: ({ title, body, open: target }: OwnNotice) =>
        ctx.events.emit("notifications.post", {
          sessionId: null,
          kind: "finished",
          title,
          body,
          urgent: false,
          open: target,
          actions: [],
        }),
    });
    ctx.registerPage({ id: "extensions", title: "Extensions", component: ExtensionsPage, hidesSidebar: true });
    ctx.registerActivityBarItem({
      id: "extensions",
      title: "Extensions",
      icon: ExtensionsIcon,
      placement: "bottom",
      order: -10,
      command: "extensions.open",
      active: shown,
      badge: () => {
        const waiting = new Set(store.requests().map((request) => request.extension)).size;
        return waiting ? `${waiting} ${waiting === 1 ? "asks" : "ask"} for access` : null;
      },
      run() {
        const asking = store.requests()[0];
        if (asking) store.select(asking.extension);
        if (!shown()) open();
        else if (!asking) activePage.set(returnTo);
      },
    });
    ctx.registerOverlay({ id: "extensions.scripts", component: MainScripts });
    ctx.registerOverlay({ id: "extensions.messageBox", component: MessageBoxDrawings });
    ctx.registerOverlay({ id: "extensions.dialog", component: ExtensionDialog });

    setPaneKeeper({ keeps: (typeId) => paneOf(typeId) !== null, component: KeptPlace });
    ctx.track(toDisposable(() => setPaneKeeper(null)));

    createRoot((dispose) => {
      ctx.track(toDisposable(dispose));
      createEffect(on(store.all, () => sync(), { defer: true }));
      createEffect(syncThemes);
      createEffect(syncFileIcons());
      followMessageBox();
      createEffect(
        on(currentProject.folder, () => tellAbout("project.read", "project.changed", projectNow()), { defer: true }),
      );
    });
    ctx.track(
      ctx.events.on("sidecar.event", ({ payload: event }) => {
        const tell = (name: string, sessionId: string, more = {}) =>
          tellAbout("sessions.read", name, { sessionId, ...more });
        if (event.type === "session.started") tell("session.started", event.payload.sessionId);
        else if (event.type === "permission.requested") tell("session.needsYou", event.payload.sessionId);
        else if (event.type === "session.ended") {
          const { sessionId, reason } = event.payload;
          const outcome = reason === "completed" ? "done" : reason === "stopped" ? "stopped" : "failed";
          tell("session.finished", sessionId, { outcome });
        }
      }),
    );
    ctx.track(
      ctx.events.on("session.viewed", ({ payload: { sessionId } }) => {
        if (sessionId) tellAbout("sessions.read", "session.shown", { sessionId });
      }),
    );
    void store.refresh();
  },
};
