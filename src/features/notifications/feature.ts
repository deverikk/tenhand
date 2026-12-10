import { invoke } from "@tauri-apps/api/core";
import { executeCommand, type Feature } from "../../core";
import type { SessionSummary } from "../session/history";
import { finishedToast, newRun, track, type Run } from "./finished";

export const notificationsFeature: Feature = {
  id: "notifications",
  activate(ctx) {
    const runs = new Map<string, Run>();

    async function finished(sessionId: string, run: Run) {
      // While Navarch is in front the session's own view already shows the reply.
      if (document.hasFocus()) return;
      const sessions = await executeCommand<SessionSummary[]>("session.list");
      const session = sessions.find((s) => s.id === sessionId) ?? { title: null, folder: null };
      await invoke("show_toast", finishedToast(session, run));
    }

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
          case "session.ended": {
            const run = runs.get(event.payload.sessionId);
            runs.delete(event.payload.sessionId);
            if (run && event.payload.reason === "completed") {
              finished(event.payload.sessionId, run).catch((error) =>
                console.error("[notifications] could not show the finished toast", error),
              );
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
