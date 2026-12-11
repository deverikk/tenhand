import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { createRoot } from "solid-js";
import { executeCommand, toDisposable, type Feature } from "../../core";
import type { SessionSummary } from "../session/history";
import { createInAppToasts, type InAppToast } from "./inApp";
import { ToastStack } from "./ToastStack";
import { finishedToast, newRun, permissionToast, toastPlace, track, type Run, type ToastText } from "./toasts";

type Session = Pick<SessionSummary, "title" | "folder">;

export const notificationsFeature: Feature = {
  id: "notifications",
  activate(ctx) {
    const runs = new Map<string, Run>();
    const waiting = new Map<string, string>();
    const inApp = createRoot((dispose) => {
      ctx.track(toDisposable(dispose));
      return createInAppToasts();
    });
    const open = (sessionId: string) => executeCommand("session.show", { sessionId });

    async function notify(
      sessionId: string,
      kind: InAppToast["kind"],
      text: (session: Session) => ToastText,
      requestId?: string,
    ) {
      const viewing = await executeCommand<string | null>("session.viewing");
      const place = toastPlace(sessionId, document.hasFocus(), viewing);
      if (place === "none") return;
      const sessions = await executeCommand<SessionSummary[]>("session.list");
      // The request may have been answered, or its run ended, while the toast was being written.
      if (requestId && !waiting.has(requestId)) return;
      const toast = text(sessions.find((s) => s.id === sessionId) ?? { title: null, folder: null });
      if (place === "app") inApp.add({ ...toast, sessionId, kind, requestId });
      else await invoke("show_toast", { toast: { sessionId, requestId, ...toast } });
    }

    const report = (shown: Promise<void>) =>
      shown.catch((error) => console.error("[notifications] could not show a toast", error));

    ctx.registerOverlay({
      id: "notifications.toasts",
      component: () => ToastStack({ toasts: inApp, onOpen: (toast) => open(toast.sessionId) }),
    });

    const opened = listen<string>("notifications://open", ({ payload: sessionId }) => open(sessionId));
    ctx.track(toDisposable(() => void opened.then((stop) => stop())));

    ctx.track(
      ctx.events.on("session.viewed", ({ payload: { sessionId } }) => {
        if (sessionId) inApp.forSession(sessionId);
      }),
    );

    ctx.track(
      ctx.events.on("sidecar.event", ({ payload: event }) => {
        switch (event.type) {
          case "session.started":
            runs.set(event.payload.sessionId, newRun());
            break;
          case "session.message": {
            const run = runs.get(event.payload.sessionId);
            if (run) track(run, event.payload.message);
            break;
          }
          case "permission.requested": {
            const request = event.payload;
            waiting.set(request.requestId, request.sessionId);
            report(
              notify(
                request.sessionId,
                "permission",
                (session) => permissionToast(session, request),
                request.requestId,
              ),
            );
            break;
          }
          case "permission.settled":
            waiting.delete(event.payload.requestId);
            inApp.answered(event.payload.requestId);
            break;
          case "session.ended": {
            const { sessionId, reason } = event.payload;
            const run = runs.get(sessionId);
            runs.delete(sessionId);
            for (const [requestId, owner] of waiting) if (owner === sessionId) waiting.delete(requestId);
            inApp.ended(sessionId);
            if (run && reason === "completed") report(notify(sessionId, "finished", (s) => finishedToast(s, run)));
            break;
          }
          case "sidecar.exited":
            runs.clear();
            waiting.clear();
            inApp.dropPermissions();
            break;
        }
      }),
    );
  },
};
