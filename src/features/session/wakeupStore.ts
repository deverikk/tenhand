import { invoke } from "@tauri-apps/api/core";
import { createRoot, createSignal } from "solid-js";
import { createStore } from "solid-js/store";
import { events } from "../../core";
import { mirrored } from "./mirror";
import { isSessionMode } from "./modes";
import { queues } from "./messageQueue";
import { isPaused, runs } from "./runs";
import { tellSession } from "./tellSession";
import { createWakeups, soonest, type SleepingSession, type Wakeup } from "./wakeups";

const CHECK_EVERY = 3_000;

const [all, setAll] = createRoot(() => createStore<Record<string, Wakeup[]>>({}));
const shown = mirrored("wakeups", { set: (id: string, wakeups: Wakeup[]) => setAll(id, wakeups) }, ["set"]);

let saving: Promise<unknown> = Promise.resolve();

export const wakeups = createWakeups({
  now: Date.now,
  get: (id) => all[id] ?? [],
  set(sessionId, wakeups) {
    shown.set(sessionId, wakeups);
    saving = saving
      .then(() => invoke("save_wakeups", { sessionId, wakeups }))
      .catch((error: unknown) => console.error("[wakeups]", error));
  },
  busy: (id) =>
    runs.running(id) || isPaused(runs.get(id)) || runs.needsYou(id) || queues.messages(id).some(({ held }) => !held),
  mode: (id) => runs.get(id)?.mode ?? null,
  wake: (id, { prompt, mode }) => tellSession(id, prompt, mode && isSessionMode(mode) ? mode : null),
  failed: (sessionId, problem) =>
    events.emit("notifications.post", {
      sessionId,
      kind: "failed",
      title: "A loop couldn't go on",
      body: problem,
      urgent: true,
      open: { command: "session.show", args: { sessionId } },
      actions: [{ label: "Open", command: "session.show", args: { sessionId } }],
    }),
});

/** The next time a session goes on by itself, or null when it doesn't. */
export const nextWakeup = (sessionId: string) => soonest(all[sessionId] ?? []);
export const sleeping = (sessionId: string) => !runs.running(sessionId) && !!nextWakeup(sessionId);
const [loopsWait, setLoopsWait] = createRoot(() => createSignal(false));
/** Says that work is planned which no session waits for yet. */
export { setLoopsWait };
export const anySleeping = () =>
  loopsWait() || Object.values(all).some((wakeups) => wakeups.some(({ problem }) => !problem));
export const forgetWakeups = (sessionId: string) => all[sessionId]?.length && shown.set(sessionId, []);

const loaded = async () => {
  for (const { sessionId, wakeups } of await invoke<SleepingSession[]>("list_wakeups")) {
    if (!all[sessionId]) setAll(sessionId, wakeups);
  }
};

export const loadWakeups = () =>
  loaded().catch((error: unknown) => console.error("[wakeups] could not read when sessions wake up", error));

/** Wakes sessions when their time comes, also for what was missed while Tenhand was closed. */
export function wakeOnTime() {
  let timer: ReturnType<typeof setInterval> | undefined;
  let ended = false;
  void loadWakeups().then(() => {
    if (!ended) timer = setInterval(() => void wakeups.look(Object.keys(all)), CHECK_EVERY);
  });
  return () => {
    ended = true;
    clearInterval(timer);
  };
}
