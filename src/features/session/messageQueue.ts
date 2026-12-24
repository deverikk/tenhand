import { invoke } from "@tauri-apps/api/core";
import { createRoot } from "solid-js";
import { executeCommand } from "../../core";
import type { StopSession } from "./feature";
import { createQueues, type SavedMessage } from "./queue";
import { sendTurn } from "./resume";
import { isPaused, runs } from "./runs";
import { sessionSettings } from "./sessionSettings";

const report = (error: unknown) => console.error("[queue]", error);

// One write at a time per app, so an older list never lands on top of a newer one.
let saving: Promise<unknown> = Promise.resolve();

export const queues = createRoot(() =>
  createQueues({
    running: runs.running,
    paused: (id) => isPaused(runs.get(id)) || !!runs.get(id)?.limited || sessionSettings.atLimit(id),
    save(sessionId, messages) {
      saving = saving.then(() => invoke("save_queue", { sessionId, messages })).catch(report);
    },
    // A session that ends meanwhile leaves its messages here, so a failure loses nothing.
    hand: (sessionId, messages) => void invoke("queue_messages", { sessionId, messages }).catch(report),
    async interrupt(sessionId) {
      runs.setStopping(sessionId, true, "Stopped to read your message");
      try {
        await executeCommand("session.stop", { sessionId } satisfies StopSession);
      } catch (error) {
        runs.setStopping(sessionId, false);
        throw error;
      }
    },
    endedBy: (id) => (runs.get(id)?.turns.at(-1)?.status === "stopped" ? "stopped" : "failed"),
    start: (sessionId, { text, attachments }) => void sendTurn(sessionId, text, attachments),
  }),
);

export const loadQueues = () =>
  invoke<{ sessionId: string; messages: SavedMessage[] }[]>("list_queues").then(queues.load).catch(report);
