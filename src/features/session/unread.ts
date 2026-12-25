import type { ChannelEvent } from "./feature";

export interface UnreadHost {
  /** The sessions whose chat is showing. */
  onScreen(): string[];
  /** Whether Tenhand is the window in use. */
  focused(): boolean;
  /** Whether it goes on, such as with a waiting message or once a plan limit resets. */
  working(sessionId: string): boolean;
  save(sessionId: string, unread: boolean): Promise<unknown>;
}

/** Marks sessions that finish while nobody looks, until they are looked at. */
export function createUnread(host: UnreadHost) {
  const started = new Set<string>();
  // Marked by hand while it was open, so the mark stays until you come back to it.
  let kept: string | null = null;

  const finished = (sessionId: string) => {
    started.delete(sessionId);
    if (host.working(sessionId)) return;
    if (!host.focused() || !host.onScreen().includes(sessionId)) void host.save(sessionId, true);
  };

  return {
    handle(event: ChannelEvent) {
      if (event.type === "session.started") started.add(event.payload.sessionId);
      else if (event.type === "session.ended") {
        if (event.payload.reason === "stopped") started.delete(event.payload.sessionId);
        else finished(event.payload.sessionId);
      } else if (event.type === "sidecar.exited") {
        for (const sessionId of [...started]) finished(sessionId);
      }
    },
    look() {
      const shown = host.onScreen();
      if (kept && !shown.includes(kept)) kept = null;
      if (!host.focused()) return;
      for (const sessionId of shown) if (sessionId !== kept) void host.save(sessionId, false);
    },
    mark(sessionId: string, unread: boolean) {
      if (unread && host.onScreen().includes(sessionId)) kept = sessionId;
      else if (kept === sessionId) kept = null;
      return host.save(sessionId, unread);
    },
  };
}
