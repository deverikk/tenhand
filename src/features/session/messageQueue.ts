import { invoke } from "@tauri-apps/api/core";
import { createRoot } from "solid-js";
import { executeCommand, ownWindow } from "../../core";
import type { StopSession } from "./feature";
import { mirrored } from "./mirror";
import type { Attachment } from "./protocol";
import { createQueues, type QueueHost, type SavedMessage } from "./queue";
import { sendTurn } from "./resume";
import { isPaused, runs } from "./runs";
import { sessionSettings } from "./sessionSettings";

const report = (error: unknown) => console.error("[queue]", error);

// One write at a time per app, so an older list never lands on top of a newer one.
let saving: Promise<unknown> = Promise.resolve();

const working: QueueHost = {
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
};

// The main window sends what waits, so a message can't go out twice.
const watching: QueueHost = {
  running: runs.running,
  paused: () => true,
  save() {},
  hand() {},
  interrupt: () => Promise.resolve(),
  endedBy: () => "stopped",
  start() {},
};

const own = createRoot(() =>
  mirrored("queues", createQueues(ownWindow ? watching : working), [
    "settle",
    "add",
    "remove",
    "restore",
    "place",
    "move",
    "edit",
    "stopEditing",
    "saveEdit",
    "sendNow",
    "sendUnsent",
    "removeUnsent",
  ]),
);

export const queues = {
  ...own,
  add: (id: string, text: string, held = false, attachments: Attachment[] = []) =>
    own.add(id, text, held, attachments, crypto.randomUUID()),
};

export const loadQueues = () =>
  invoke<{ sessionId: string; messages: SavedMessage[] }[]>("list_queues").then(queues.load).catch(report);
