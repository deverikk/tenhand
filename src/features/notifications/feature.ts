import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { executeCommand, toDisposable, type Feature } from "../../core";
import type { SessionSummary } from "../session/history";
import { finishedToast, newRun, permissionToast, track, type Run, type ToastText } from "./toasts";

type Session = Pick<SessionSummary, "title" | "folder">;

export const notificationsFeature: Feature = {
  id: "notifications",
  activate(ctx) {
    const runs = new Map<string, Run>();

    function notify(sessionId: string, text: (session: Session) => ToastText) {
      // While Navarch is in front the session's own view already shows what happened.
      if (document.hasFocus()) return;
      executeCommand<SessionSummary[]>("session.list")
        .then((sessions) => {
          const session = sessions.find((s) => s.id === sessionId) ?? { title: null, folder: null };
          return invoke("show_toast", { toast: { sessionId, ...text(session) } });
        })
        .catch((error) => console.error("[notifications] could not show a toast", error));
    }

    const opened = listen<string>("notifications://open", ({ payload: sessionId }) =>
      executeCommand("session.show", { sessionId }),
    );
    ctx.track(toDisposable(() => void opened.then((stop) => stop())));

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
            notify(request.sessionId, (session) => permissionToast(session, request));
            break;
          }
          case "session.ended": {
            const run = runs.get(event.payload.sessionId);
            runs.delete(event.payload.sessionId);
            if (run && event.payload.reason === "completed") {
              notify(event.payload.sessionId, (session) => finishedToast(session, run));
            }
            break;
          }
          case "sidecar.exited":
            runs.clear();
            break;
        }
      }),
    );
  },
};
