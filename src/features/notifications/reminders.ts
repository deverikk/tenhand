const MINUTE = 60_000;

/** Minutes to wait before a reminder; 0 is off. */
export const REMIND_AFTER = [0, 5, 10, 15, 30, 60];
const MOST = 3;

export interface Waiting {
  requestId: string;
  sessionId: string;
  /** When Claude asked. */
  at: number;
  /** When the wait for the next reminder began. */
  since: number;
  sent: number;
}

export function createReminders() {
  let waiting: Waiting[] = [];
  const keep = (test: (one: Waiting) => boolean) => void (waiting = waiting.filter(test));

  return {
    add: (requestId: string, sessionId: string, now: number) =>
      void waiting.push({ requestId, sessionId, at: now, since: now, sent: 0 }),
    settled: (requestId: string) => keep((one) => one.requestId !== requestId),
    ended: (sessionId: string) => keep((one) => one.sessionId !== sessionId),
    clear: () => keep(() => false),
    /** Once one is due, the oldest of every waiting session, so reminders come together. Empty while none is. */
    due(now: number, minutes: number, looking: (sessionId: string) => boolean): Waiting[] {
      for (const one of waiting) if (looking(one.sessionId)) one.since = now;
      if (!minutes) return [];
      const away = waiting.filter((one) => !looking(one.sessionId));
      if (!away.some((one) => one.sent < MOST && now - one.since >= minutes * MINUTE)) return [];
      for (const one of away) {
        one.since = now;
        one.sent += 1;
      }
      const oldest = new Map<string, Waiting>();
      for (const one of away) if (!oldest.has(one.sessionId)) oldest.set(one.sessionId, one);
      return [...oldest.values()];
    },
  };
}
