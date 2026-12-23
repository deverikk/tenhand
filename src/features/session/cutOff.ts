import { invoke } from "@tauri-apps/api/core";
import { createRoot, createSignal } from "solid-js";
import { executeCommand } from "../../core";
import type { OpenedSession } from "./feature";
import type { SessionSummary } from "./history";
import { resumeSession } from "./resume";
import { runs } from "./runs";
import { loadTranscript } from "./transcript";

const [closed, setClosed] = createRoot(() => createSignal<SessionSummary[]>([]));

/** Sessions that were running when Tenhand closed unexpectedly, until each goes on or they are dismissed. */
export { closed };

export const dismissClosed = () => setClosed([]);

export const forgetClosed = (sessionId: string) =>
  void setClosed((sessions) => sessions.filter((session) => session.id !== sessionId));

export async function loadCutOff() {
  try {
    const ids = await invoke<string[]>("take_crashed_sessions");
    if (!ids.length) return;
    const sessions = await executeCommand<SessionSummary[]>("session.list");
    setClosed(sessions.filter((session) => ids.includes(session.id)));
  } catch (error) {
    console.error("[session] could not read which sessions were cut off", error);
  }
}

/** Carries a session on from where it stopped, or opens it when that needs a look first. */
export async function continueClosed(sessionId: string) {
  forgetClosed(sessionId);
  if (runs.running(sessionId)) return;
  try {
    const session = await executeCommand<OpenedSession>("session.open", { sessionId });
    await loadTranscript(sessionId, session);
    if (runs.running(sessionId)) return;
    if (runs.get(sessionId)?.failure?.cutOff) {
      return await resumeSession(sessionId, {
        cwd: session.folder,
        model: session.model ?? undefined,
        effort: session.effort ?? undefined,
      });
    }
  } catch (error) {
    console.error("[session] could not go on with a session", error);
  }
  await executeCommand("session.show", { sessionId });
}
