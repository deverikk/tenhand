import type { SDKMessage, SDKResultMessage, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";

// A finished background task starts a turn of its own a moment later, unless nobody asked for the news.
const NEWS_GRACE_MS = 2_000;
// How long Claude Code itself waits for background tasks after the last turn of a one-shot run.
const BACKGROUND_LIMIT_MS = 10 * 60_000;

export interface Ending {
  reason: "completed" | "stopped" | "failed";
  error?: string;
}

export interface RunningQuery extends AsyncIterable<SDKMessage> {
  interrupt(): Promise<unknown>;
}

/** The messages a run reads from while it is open. */
export class Inbox implements AsyncIterable<SDKUserMessage> {
  #waiting: SDKUserMessage[] = [];
  #closed = false;
  #wake = () => {};

  get closed() {
    return this.#closed;
  }

  send(text: string) {
    if (this.#closed) throw new Error("the run doesn't take messages anymore");
    this.#waiting.push({
      type: "user",
      message: { role: "user", content: [{ type: "text", text }] },
      parent_tool_use_id: null,
    });
    this.#wake();
  }

  close() {
    this.#closed = true;
    this.#wake();
  }

  async *[Symbol.asyncIterator]() {
    while (true) {
      const next = this.#waiting.shift();
      if (next) yield next;
      else if (this.#closed) return;
      else await new Promise<void>((resolve) => (this.#wake = resolve));
    }
  }
}

/**
 * One Claude Code process working on a session. It stays open while Claude works or has background
 * tasks left, because permission answers and Stop travel over the same input as messages. It closes
 * as soon as Claude is idle: a process left waiting would lock the session's folder on Windows.
 */
export class Run {
  readonly inbox = new Inbox();
  readonly #abort: AbortController;
  #query?: RunningQuery;
  #stopping = false;
  #idle = false;
  #answered = false;
  #reportsState = false;
  #tasks = 0;
  #failure: string | null = null;
  #timer?: NodeJS.Timeout;

  constructor(abort: AbortController) {
    this.#abort = abort;
  }

  async follow(query: RunningQuery, onMessage: (message: SDKMessage) => void): Promise<Ending> {
    this.#query = query;
    try {
      for await (const message of query) {
        onMessage(message);
        this.#track(message);
      }
      return this.#ending();
    } catch (error) {
      return this.#ending(error);
    } finally {
      clearTimeout(this.#timer);
      this.inbox.close();
    }
  }

  stop() {
    this.#stopping = true;
    if (this.#query) this.#interrupt(this.#query);
    else this.#abort.abort();
  }

  #interrupt(query: RunningQuery) {
    query.interrupt().then(
      () => this.#idle && this.inbox.close(),
      () => this.#abort.abort(),
    );
  }

  #ending(error?: unknown): Ending {
    if (this.#stopping || this.#abort.signal.aborted) return { reason: "stopped" };
    if (this.#failure !== null) return { reason: "failed", error: this.#failure };
    if (error === undefined) return { reason: "completed" };
    return { reason: "failed", error: error instanceof Error ? error.message : String(error) };
  }

  #track(message: SDKMessage) {
    if (message.type === "result") {
      this.#answered = true;
      this.#failure = failureText(message);
      // Older versions of Claude Code don't say when they're idle.
      if (!this.#reportsState) this.#nowIdle();
    } else if (message.type === "system" && message.subtype === "init") {
      // An interrupt sent before Claude Code has read the message has no effect.
      if (this.#stopping && !this.inbox.closed && this.#query) this.#interrupt(this.#query);
    } else if (message.type === "system" && message.subtype === "background_tasks_changed") {
      this.#tasks = message.tasks.length;
      if (this.#idle && !this.#tasks) this.#closeIn(NEWS_GRACE_MS);
    } else if (message.type === "system" && message.subtype === "session_state_changed") {
      this.#reportsState = true;
      if (message.state === "idle") return this.#nowIdle();
      this.#idle = false;
      clearTimeout(this.#timer);
    }
  }

  #nowIdle() {
    if (!this.#answered && !this.#stopping) return;
    this.#idle = true;
    if (this.#stopping || !this.#tasks) this.inbox.close();
    else this.#closeIn(BACKGROUND_LIMIT_MS);
  }

  #closeIn(ms: number) {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      // Closing alone would leave the tasks running until Claude Code's own limit; an interrupt ends them.
      if (this.#tasks && this.#query) this.#interrupt(this.#query);
      else this.inbox.close();
    }, ms);
  }
}

function failureText(result: SDKResultMessage): string | null {
  if (!result.is_error) return null;
  const text = result.subtype === "success" ? result.result : result.errors.join("; ");
  return text ? `Claude Code returned an error result: ${text}` : "Claude Code stopped with an error.";
}
