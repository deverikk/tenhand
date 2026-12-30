import { events, executeCommand } from "../../core";
import type { LoadHistory, OpenedSession } from "./feature";
import type { EventPayloads } from "./protocol";
import { runs } from "./runs";

/** Messages in one part. The sidecar also keeps a part from getting too big. */
const PART = 300;

const FAILED = "Couldn't load this session's messages.";

/** The newest part of a session, up to where a rewound one goes on. */
export const newestPart = (sessionId: string, { cwd, resumeAt }: OpenedSession): LoadHistory => ({
  sessionId,
  cwd,
  limit: PART,
  ...(resumeAt && { until: resumeAt }),
});

export function askHistory(asked: LoadHistory): Promise<EventPayloads["session.history"]> {
  const { sessionId, before } = asked;
  return new Promise((resolve, reject) => {
    const sub = events.on("sidecar.event", ({ payload: event }) => {
      if (event.type === "session.history") {
        if (event.payload.sessionId !== sessionId || event.payload.before !== before) return;
        sub.dispose();
        return resolve(event.payload);
      }
      if (event.type === "sidecar.exited") {
        sub.dispose();
        return reject(new Error("The connection to Claude Code was lost."));
      }
      if (event.type !== "error") return;
      const { command, message } = event.payload;
      if (typeof command !== "object" || command.type !== "session.history") return;
      if (command.sessionId !== sessionId || command.before !== before) return;
      sub.dispose();
      reject(new Error(message || FAILED));
    });
    executeCommand("session.loadHistory", asked).catch((error) => {
      sub.dispose();
      reject(error);
    });
  });
}

const loading = new Map<string, { cursor: string; load: Promise<void> }>();

/** Loads the part before what is there of a chat. */
export function loadEarlier(sessionId: string): Promise<void> {
  const earlier = runs.get(sessionId)?.earlier;
  if (!earlier) return Promise.resolve();
  const { cursor, cwd } = earlier;
  const under = loading.get(sessionId);
  if (under?.cursor === cursor) return under.load;
  runs.setEarlier(sessionId, "loading");
  const load = askHistory({ sessionId, cwd, limit: PART, before: cursor })
    .then((part) => runs.addEarlier(part))
    .catch((error: unknown) => {
      runs.setEarlier(sessionId, "failed");
      throw error;
    })
    .finally(() => loading.get(sessionId)?.cursor === cursor && loading.delete(sessionId));
  loading.set(sessionId, { cursor, load });
  return load;
}

/** Makes sure a turn is there with all that was said and done in it. */
export async function loadBackTo(sessionId: string, turn: number) {
  while (turn >= 0 && (runs.get(sessionId)?.earlier?.turns ?? 0) > turn) await loadEarlier(sessionId);
}

export const loadWhole = (sessionId: string) => loadBackTo(sessionId, 0);
