import { storedSettings } from "../../core";
import { nextDetail, parseDetail, type Detail } from "./folding";

interface ChatDetail {
  usual: Detail;
  /** The sessions that show more or less than usual. */
  sessions: Record<string, Detail>;
}

function parse(raw: string | null): ChatDetail {
  let saved: { usual?: unknown; sessions?: unknown } | null = null;
  try {
    saved = JSON.parse(raw ?? "null");
  } catch {
    // A damaged value falls back to the usual.
  }
  const sessions = Object.entries(saved?.sessions ?? {}).flatMap(([id, value]) => {
    const detail = parseDetail(value);
    return detail ? [[id, detail] as const] : [];
  });
  return { usual: parseDetail(saved?.usual) ?? "normal", sessions: Object.fromEntries(sessions) };
}

const saved = storedSettings("tenhand.chatDetail", parse);

export const chatDetail = {
  usual: () => saved.value().usual,
  setUsual: (usual: Detail) => saved.update({ usual }),
  of: (sessionId: string) => saved.value().sessions[sessionId] ?? saved.value().usual,
  set(sessionId: string, detail: Detail) {
    saved.update({ sessions: { ...saved.value().sessions, [sessionId]: detail } });
  },
  step(sessionId: string) {
    this.set(sessionId, nextDetail(this.of(sessionId)));
  },
};
