import { comparablePath } from "./paths";

/** What a link meant when its message was written, to notice a file or line that changed since. */
export interface Remembered {
  /** Relative to the session's folder. */
  shown: string;
  path: string;
  lineText: string | null;
}

type Message = Record<string, Remembered>;

const MAX_MESSAGES = 400;

/** A short, stable name for a message, so its links are found again when the session reopens. */
export function messageKey(cwd: string, text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (const char of `${comparablePath(cwd)}\n${text}`) {
    const code = char.codePointAt(0)!;
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}

function parse(raw: string | null): Map<string, Message> {
  try {
    const saved: unknown = JSON.parse(raw ?? "[]");
    return new Map(Array.isArray(saved) ? (saved as [string, Message][]) : []);
  } catch {
    return new Map();
  }
}

export function createFileMemory(store: { load(): string | null; save(text: string): void }) {
  let messages: Map<string, Message> | undefined;
  const all = () => (messages ??= parse(store.load()));
  return {
    get: (message: string, ref: string): Remembered | undefined => all().get(message)?.[ref],
    /** Keeps the first thing seen: later reads may already be of a changed file. */
    add(message: string, found: Message) {
      const known = all().get(message) ?? {};
      const fresh = Object.entries(found).filter(([ref]) => !known[ref]);
      if (!fresh.length) return;
      all().delete(message);
      all().set(message, { ...known, ...Object.fromEntries(fresh) });
      for (const oldest of all().keys()) {
        if (all().size <= MAX_MESSAGES) break;
        all().delete(oldest);
      }
      store.save(JSON.stringify([...all()]));
    },
  };
}
