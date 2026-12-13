const RECENT_LIMIT = 50;

export const noteViewed = (recent: string[], sessionId: string): string[] =>
  [sessionId, ...recent.filter((id) => id !== sessionId)].slice(0, RECENT_LIMIT);

export function switchOrder<T extends { id: string; updatedAt: number }>(
  sessions: T[],
  recent: string[],
  viewing: string | null,
): T[] {
  const seen = new Map(recent.map((id, index) => [id, index]));
  const place = (session: T) => seen.get(session.id) ?? Infinity;
  return sessions
    .filter((session) => session.id !== viewing)
    .sort((a, b) => place(a) - place(b) || b.updatedAt - a.updatedAt);
}
