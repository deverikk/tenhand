import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { SDKMessage, SDKResultMessage, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { promptBlocks } from "./attachments.ts";
import type { Attachment, EndReason, MessagesRead, WaitingMessage } from "./protocol.ts";

// A finished background task starts a turn of its own a moment later, unless nobody asked for the news.
const NEWS_GRACE_MS = 2_000;
// How long Claude Code itself waits for background tasks after the last turn of a one-shot run.
const BACKGROUND_LIMIT_MS = 10 * 60_000;
// A session that asked to be woken may keep its tasks until then.
const WAKE_GRACE_MS = 5_000;
const HOLD_LIMIT_MS = 1_500;
// A suggested next message that takes longer isn't worth waiting for.
export const SUGGESTION_LIMIT_MS = 3_000;
// Older versions of Claude Code don't say that a message has arrived.
const ARRIVAL_LIMIT_MS = 1_000;

export interface Ending {
  reason: EndReason;
  error?: string;
}

export interface RunningQuery extends AsyncIterable<SDKMessage> {
  interrupt(): Promise<unknown>;
  /** Missing from the SDK's types. False when Claude has already read the message. */
  cancelAsyncMessage?(uuid: string): Promise<boolean>;
}

type Read = Omit<MessagesRead, "sessionId">;

/** A message given to Claude Code that Claude hasn't read yet. */
interface Handed extends WaitingMessage {
  uuid: string;
  arrived: Promise<void>;
  arrive(): void;
}

// Missing from the SDK's types.
interface CommandLifecycle {
  type: "command_lifecycle";
  command_uuid: string;
  state: "queued" | "started" | "completed" | "cancelled";
}

const asLifecycle = (message: SDKMessage) => {
  const event = message as unknown as CommandLifecycle;
  return event.type === "command_lifecycle" ? event : null;
};

/** The messages a run reads from while it is open. */
export class Inbox implements AsyncIterable<SDKUserMessage> {
  #waiting: SDKUserMessage[] = [];
  #closed = false;
  #wake = () => {};

  get closed() {
    return this.#closed;
  }

  send(text: string, attachments?: Attachment[], uuid?: SDKUserMessage["uuid"]) {
    if (this.#closed) throw new Error("the run doesn't take messages anymore");
    this.#waiting.push({
      type: "user",
      message: { role: "user", content: promptBlocks(text, attachments) },
      parent_tool_use_id: null,
      ...(uuid && { uuid }),
    });
    this.#wake();
  }

  /** Takes back a message that hasn't left yet. */
  withdraw(uuid: string): boolean {
    const index = this.#waiting.findIndex((message) => message.uuid === uuid);
    if (index >= 0) this.#waiting.splice(index, 1);
    return index >= 0;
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
  readonly #onRead: (read: Read) => void;
  #query?: RunningQuery;
  #stopping = false;
  #idle = false;
  #answered = false;
  #reportsState = false;
  #tasks = 0;
  #wakesAt = 0;
  #holds = 0;
  #failure: string | null = null;
  #overLimit = false;
  #timer?: NodeJS.Timeout;
  #wanted: WaitingMessage[] = [];
  #handed: Handed[] = [];
  #read = new Set<string>();
  #syncing = false;
  #begun = false;
  #turnOver = false;
  #opening: Handed[] = [];

  constructor(abort: AbortController, onRead: (read: Read) => void = () => {}) {
    this.#abort = abort;
    this.#onRead = onRead;
  }

  async follow(query: RunningQuery, onMessage: (message: SDKMessage) => void): Promise<Ending> {
    this.#query = query;
    try {
      for await (const message of query) {
        const lifecycle = asLifecycle(message);
        if (lifecycle) {
          this.#trackMessage(lifecycle);
          continue;
        }
        this.#open();
        onMessage(message);
        this.#track(message);
      }
      return this.#ending();
    } catch (error) {
      return this.#ending(error);
    } finally {
      this.#open();
      clearTimeout(this.#timer);
      this.inbox.close();
    }
  }

  /**
   * Makes `messages` what Claude reads after its current step, in this order. They are kept back
   * until Claude has begun, or it would read them together with the message that started the run.
   */
  queue(messages: WaitingMessage[]) {
    this.#wanted = messages;
    if (this.#begun && !this.#syncing) void this.#sync();
  }

  #begin() {
    if (this.#begun) return;
    this.#begun = true;
    void this.#sync();
  }

  /** Keeps the run open a moment longer, for a question only this process can answer quickly. */
  hold(answer: Promise<unknown>, most = HOLD_LIMIT_MS) {
    this.#holds++;
    void Promise.race([answer.catch(() => {}), delay(most, undefined, { ref: false })]).then(() => {
      this.#holds--;
      this.#rest();
    });
  }

  /** Stops because the session has cost as much as it may. */
  stopAtLimit(turnDown = () => {}) {
    if (this.#stopping) return;
    this.#overLimit = true;
    this.stop(turnDown);
  }

  /** `turnDown` answers what Claude is asking, which would otherwise hold the interrupt up. */
  stop(turnDown = () => {}) {
    this.#stopping = true;
    const query = this.#query;
    const interrupt = () => {
      turnDown();
      if (query) this.#interrupt(query);
      else this.#abort.abort();
    };
    // Claude reads what waits after an answer or an interrupt, so none may be left with it by then.
    if (query && this.#handed.length) void this.#takeBack(this.#handed).then(interrupt);
    else interrupt();
  }

  async #sync() {
    this.#syncing = true;
    try {
      while (!this.#stopping && !this.inbox.closed) {
        const wanted = this.#wanted.filter(({ id }) => !this.#read.has(id));
        const kept = sharedStart(this.#handed, wanted);
        if (kept === this.#handed.length) {
          for (const message of wanted.slice(kept)) this.#hand(message);
          return;
        }
        if (!(await this.#takeBack(this.#handed.slice(kept)))) return;
      }
    } finally {
      this.#syncing = false;
      this.#rest();
    }
  }

  #hand({ id, text, attachments }: WaitingMessage) {
    const uuid = randomUUID();
    let arrive = () => {};
    const arrived = new Promise<void>((resolve) => (arrive = resolve));
    this.#handed.push({ id, text, attachments, uuid, arrived, arrive });
    this.inbox.send(text, attachments, uuid);
  }

  /** Afterwards none of the messages waits with Claude Code: they are back here, or read. */
  async #takeBack(messages: Handed[]): Promise<boolean> {
    try {
      await Promise.all(
        messages.map(async (message) => {
          const back = this.inbox.withdraw(message.uuid) || (await this.#cancel(message));
          if (back) this.#drop(message);
          else this.#started(message);
        }),
      );
      return true;
    } catch {
      return false;
    }
  }

  async #cancel({ uuid, arrived }: Handed) {
    // A cancel that overtakes its message finds nothing to cancel.
    await Promise.race([arrived, delay(ARRIVAL_LIMIT_MS, undefined, { ref: false })]);
    return (await this.#query?.cancelAsyncMessage?.(uuid)) ?? false;
  }

  #drop(message: Handed) {
    this.#handed = this.#handed.filter((other) => other !== message);
  }

  #started(message: Handed) {
    if (!this.#handed.includes(message)) return;
    this.#drop(message);
    this.#read.add(message.id);
    if (this.#turnOver) this.#opening.push(message);
    else this.#onRead(readTogether([message], false));
  }

  /** Messages that wait when a turn ends open the next one together, as one prompt. */
  #open() {
    if (!this.#opening.length) return;
    const messages = this.#opening;
    this.#opening = [];
    this.#turnOver = false;
    this.#onRead(readTogether(messages, true));
  }

  #trackMessage({ command_uuid: uuid, state }: CommandLifecycle) {
    const message = this.#handed.find((handed) => handed.uuid === uuid);
    if (!message) return;
    message.arrive();
    if (state === "cancelled") this.#drop(message);
    else if (state !== "queued") this.#started(message);
  }

  #interrupt(query: RunningQuery) {
    query.interrupt().then(
      () => this.#idle && this.inbox.close(),
      () => this.#abort.abort(),
    );
  }

  #ending(error?: unknown): Ending {
    if (this.#overLimit) return { reason: "limit" };
    if (this.#stopping || this.#abort.signal.aborted) return { reason: "stopped" };
    if (this.#failure !== null) return { reason: "failed", error: this.#failure };
    if (error === undefined) return { reason: "completed" };
    return { reason: "failed", error: error instanceof Error ? error.message : String(error) };
  }

  #track(message: SDKMessage) {
    if (message.type === "stream_event" || message.type === "assistant" || message.type === "result") this.#begin();
    this.#wakesAt = wakeupIn(message) ?? this.#wakesAt;
    if (message.type === "result") {
      this.#answered = true;
      this.#failure = failureText(message);
      if (message.subtype === "error_max_budget_usd") this.#overLimit = true;
      const { user_message_uuids: read = [] } = message as { user_message_uuids?: string[] };
      for (const handed of this.#handed.filter(({ uuid }) => read.includes(uuid))) this.#started(handed);
      this.#turnOver = true;
      // Older versions of Claude Code don't say when they're idle.
      if (!this.#reportsState) this.#nowIdle();
    } else if (message.type === "system" && message.subtype === "init") {
      this.#turnOver = false;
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
    this.#rest();
  }

  /** Closes the run once Claude is idle and nothing is left for it to read. */
  #rest() {
    if (!this.#idle || (!this.#stopping && (this.#holds || this.#busyWithMessages()))) return;
    if (this.#stopping || !this.#tasks) this.inbox.close();
    else this.#closeIn(Math.max(BACKGROUND_LIMIT_MS, this.#wakesAt + WAKE_GRACE_MS - Date.now()));
  }

  #busyWithMessages() {
    return this.#syncing || this.#handed.length > 0;
  }

  #closeIn(ms: number) {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      if (this.#busyWithMessages()) return;
      // Closing alone would leave the tasks running until Claude Code's own limit; an interrupt ends them.
      if (this.#tasks && this.#query) this.#interrupt(this.#query);
      else this.inbox.close();
    }, ms);
  }
}

function wakeupIn(message: SDKMessage): number | null {
  if (message.type !== "user" || message.parent_tool_use_id) return null;
  const { scheduledFor, stopped } = (message.tool_use_result ?? {}) as { scheduledFor?: unknown; stopped?: unknown };
  if (stopped === true) return 0;
  return typeof scheduledFor === "number" ? scheduledFor : null;
}

function readTogether(messages: WaitingMessage[], ownTurn: boolean): Read {
  const attachments = messages.flatMap((message) => message.attachments ?? []);
  return {
    messageIds: messages.map(({ id }) => id),
    text: messages.flatMap(({ text }) => text || []).join("\n"),
    ...(attachments.length && { attachments }),
    ownTurn,
  };
}

const sameMessage = (one: WaitingMessage, other: WaitingMessage | undefined) =>
  one.id === other?.id &&
  one.text === other.text &&
  JSON.stringify(one.attachments ?? []) === JSON.stringify(other.attachments ?? []);

function sharedStart(handed: readonly WaitingMessage[], wanted: readonly WaitingMessage[]): number {
  let count = 0;
  while (count < handed.length && sameMessage(handed[count], wanted[count])) count++;
  return count;
}

function failureText(result: SDKResultMessage): string | null {
  if (!result.is_error) return null;
  const text = result.subtype === "success" ? result.result : result.errors.join("; ");
  return text ? `Claude Code returned an error result: ${text}` : "Claude Code stopped with an error.";
}
