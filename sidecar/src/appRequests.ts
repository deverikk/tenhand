import { randomUUID } from "node:crypto";

interface Pending<Reply> {
  sessionId: string;
  answer(reply: Reply | { error: string }): void;
}

/** What Claude's tools ask the app for, until it answers. */
export class AppRequests<Reply extends { error?: string }> {
  readonly #pending = new Map<string, Pending<Reply>>();
  readonly #late: string;
  readonly #timeout: number;

  constructor(late: string, timeout: number) {
    this.#late = late;
    this.#timeout = timeout;
  }

  ask(sessionId: string, send: (requestId: string) => void): Promise<Reply | { error: string }> {
    const requestId = randomUUID();
    return new Promise((resolve) => {
      const answer = (reply: Reply | { error: string }) => {
        clearTimeout(timer);
        this.#pending.delete(requestId);
        resolve(reply);
      };
      const timer = setTimeout(() => answer({ error: this.#late }), this.#timeout);
      this.#pending.set(requestId, { sessionId, answer });
      send(requestId);
    });
  }

  /** Returns false for a request nobody is waiting on. */
  answer(requestId: string, reply: Reply): boolean {
    const waiting = this.#pending.get(requestId);
    waiting?.answer(reply);
    return waiting !== undefined;
  }

  /** Ends the session's open requests, as when it stops. */
  cancel(sessionId: string) {
    for (const waiting of [...this.#pending.values()]) {
      if (waiting.sessionId === sessionId) waiting.answer({ error: "The session stopped." });
    }
  }
}
