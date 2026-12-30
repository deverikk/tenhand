import { noticesOf, outlineOf } from "./outline.ts";
import type { HistoryMessage, HistoryPart } from "./protocol.ts";
import { turnStarts } from "./turns.ts";

const MOST_LETTERS = 4_000_000;
const KEPT_MS = 2 * 60_000;
/** Two chats can stand side by side. */
const MOST_KEPT = 2;

/** Where the newest part starts: at the first turn from which everything fits, or else at the last turn. */
export function partStart(messages: HistoryMessage[], limit: number, letters = MOST_LETTERS): number {
  let room = letters;
  let from = messages.length;
  while (from > 0 && messages.length - from < limit) {
    room -= JSON.stringify(messages[from - 1]).length;
    if (room < 0) break;
    from--;
  }
  if (!from) return 0;
  const starts = turnStarts(messages);
  const start = starts.find((at) => at >= from) ?? starts.at(-1) ?? 0;
  return start === starts[0] ? 0 : start;
}

/** What `until` leaves out was rewound, so a part that is counted from the end must not start there. */
function upTo(messages: HistoryMessage[], until: string | undefined): HistoryMessage[] {
  const at = until === undefined ? -1 : messages.findIndex(({ uuid }) => uuid === until);
  return at < 0 ? messages : messages.slice(0, at + 1);
}

interface Kept {
  cursor: string;
  messages: HistoryMessage[];
  timer: NodeJS.Timeout;
}

export interface Asked {
  sessionId: string;
  cwd: string;
  limit?: number;
  before?: string;
  until?: string;
}

type ReadHistory = (sessionId: string, cwd: string) => Promise<HistoryMessage[]>;

/** Hands a session's messages out in parts, and holds what comes before for a while so it isn't read again. */
export class HistoryParts {
  readonly #kept = new Map<string, Kept>();
  readonly #read: ReadHistory;

  constructor(read: ReadHistory) {
    this.#read = read;
  }

  async answer({ sessionId, cwd, limit, before, until }: Asked): Promise<HistoryPart> {
    const all = before === undefined ? await this.#read(sessionId, cwd) : await this.#before(sessionId, cwd, before);
    const shown = limit === undefined ? all : upTo(all, until);
    const start = limit === undefined ? 0 : partStart(shown, limit);
    this.forget(sessionId);
    if (!start) return { messages: all };
    const cursor = shown[start].uuid;
    const rest = shown.slice(0, start);
    this.#keep(sessionId, cursor, rest);
    const earlier = before === undefined ? { cursor, outline: outlineOf(rest), notices: noticesOf(all) } : { cursor };
    return { messages: shown.slice(start), earlier };
  }

  forget(sessionId: string) {
    clearTimeout(this.#kept.get(sessionId)?.timer);
    this.#kept.delete(sessionId);
  }

  async #before(sessionId: string, cwd: string, cursor: string): Promise<HistoryMessage[]> {
    const kept = this.#kept.get(sessionId);
    if (kept?.cursor === cursor) return kept.messages;
    const all = await this.#read(sessionId, cwd);
    const at = all.findIndex(({ uuid }) => uuid === cursor);
    if (at < 0) throw new Error("This session has changed since it was opened.");
    return all.slice(0, at);
  }

  #keep(sessionId: string, cursor: string, messages: HistoryMessage[]) {
    const timer = setTimeout(() => this.forget(sessionId), KEPT_MS).unref();
    this.#kept.set(sessionId, { cursor, messages, timer });
    const [oldest] = this.#kept.keys();
    if (this.#kept.size > MOST_KEPT) this.forget(oldest);
  }
}
