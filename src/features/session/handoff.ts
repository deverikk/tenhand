import { invoke } from "@tauri-apps/api/core";
import { createRoot, createSignal } from "solid-js";
import { events, executeCommand } from "../../core";
import type { SessionMode } from "./protocol";
import type { EffortChoice } from "./effort";
import type { SamePlace, SessionStart } from "./current";

export interface HandingOff {
  sessionId: string;
  title: string;
  /** Where Claude Code runs it, for the summary. */
  cwd: string;
  place: SamePlace;
  mode?: SessionMode;
  model: string | null;
  effort: EffortChoice;
}

/** What starts the new session. */
export interface StartHandoff {
  from: string;
  title: string;
  place: SamePlace;
  archive: boolean;
  start: SessionStart & { id: string };
}

/** The session whose hand off dialog is open. */
export const [handingOff, setHandingOff] = createRoot(() => createSignal<HandingOff | null>(null));

export interface HandedOff {
  to: string;
  at: number;
}

const KEY = "tenhand.session.handedOff";
const KEEP = 200;

function read(): Record<string, HandedOff> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "null") ?? {};
  } catch {
    return {};
  }
}

/** Which sessions went on in another one. */
export const handedOff = createRoot(() => {
  const [all, setAll] = createSignal(read());
  // Written by the main window, while the old session may be in one of its own.
  addEventListener("storage", ({ key }) => key === KEY && setAll(read()));
  return {
    of: (sessionId: string): HandedOff | undefined => all()[sessionId],
    from: (sessionId: string) => Object.entries(all()).find(([, { to }]) => to === sessionId)?.[0],
    note(from: string, to: string) {
      const { [from]: _, ...others } = all();
      setAll({ ...Object.fromEntries(Object.entries(others).slice(1 - KEEP)), [from]: { to, at: Date.now() } });
      localStorage.setItem(KEY, JSON.stringify(all()));
    },
  };
});

export interface Draft {
  stop(): void;
}

/** Claude's summary, as it is being written. `onEnd` gets a reason when there is none. */
export function draftHandoff(of: HandingOff, onText: (text: string) => void, onEnd: (problem?: string) => void): Draft {
  const requestId = crypto.randomUUID();
  const finish = (problem?: string) => {
    sub.dispose();
    onEnd(problem);
  };
  const sub = events.on("sidecar.event", ({ payload: event }) => {
    if (event.type === "sidecar.exited") return finish("the connection to Claude Code was lost");
    if (event.type !== "handoff.drafted" || event.payload.requestId !== requestId) return;
    const { text, done, error } = event.payload;
    if (text) onText(text);
    if (error !== undefined) finish(error);
    else if (done) finish();
  });
  invoke("draft_handoff", { sessionId: of.sessionId, cwd: of.cwd, model: of.model, requestId }).catch((error) =>
    finish(String(error)),
  );
  return {
    stop() {
      sub.dispose();
      void invoke("stop_handoff", { requestId }).catch(() => {});
    },
  };
}

/** Names the new session, and archives the old one, only once Claude has taken over. */
export function onceTakenOver({ from, title, archive, start }: StartHandoff) {
  const sub = events.on("sidecar.event", ({ payload: event }) => {
    if (event.type === "sidecar.exited") return sub.dispose();
    if (event.type === "session.ended" && event.payload.sessionId === start.id) return sub.dispose();
    if (event.type !== "session.message" || event.payload.sessionId !== start.id) return;
    if (event.payload.message.type !== "assistant") return;
    sub.dispose();
    const failed = (error: unknown) => console.error("[session] could not finish the hand off", error);
    executeCommand("session.rename", { sessionId: start.id, title }).catch(failed);
    if (archive) executeCommand("session.archive", { sessionIds: [from] }).catch(failed);
  });
}
