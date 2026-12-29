import { createMemo, createSignal } from "solid-js";

export interface Entry {
  id: number;
  // Null for plan limit entries, which belong to the account.
  sessionId: string | null;
  kind: "finished" | "failed" | "limitReached" | "limitReset" | "github";
  title: string;
  body: string;
  createdAt: number;
  read: boolean;
  /** Where opening it goes when it isn't a session, such as a pull request. */
  target?: string | null;
}

export type NewEntry = Omit<Entry, "id" | "createdAt">;

export interface Asking {
  requestId: string;
  sessionId: string;
  title: string;
  body: string;
  approvable: boolean;
  at: number;
}

export interface InboxStore {
  list(): Promise<Entry[]>;
  add(entry: NewEntry): Promise<Entry>;
  read(ids: number[]): Promise<void>;
}

export function createInbox(store: InboxStore) {
  const [entries, setEntries] = createSignal<Entry[]>([]);
  const [asking, setAsking] = createSignal<Asking[]>([]);
  const [loaded, setLoaded] = createSignal(false);
  const [loadError, setLoadError] = createSignal<string | null>(null);
  const unread = createMemo(() => entries().filter((entry) => !entry.read));

  const markRead = async (ids: number[]) => {
    if (!ids.length) return;
    setEntries((all) => all.map((entry) => (ids.includes(entry.id) ? { ...entry, read: true } : entry)));
    await store.read(ids);
  };

  return {
    entries,
    asking,
    unread,
    count: () => unread().length + asking().length,
    loaded,
    loadError,
    async load() {
      setLoadError(null);
      try {
        setEntries(await store.list());
        setLoaded(true);
      } catch (error) {
        setLoadError(String(error));
        throw error;
      }
    },
    async add(entry: NewEntry) {
      const saved = await store.add(entry);
      setEntries((all) => [saved, ...all]);
    },
    ask(request: Asking) {
      setAsking((all) => [...all.filter((a) => a.requestId !== request.requestId), request]);
    },
    settled(requestId: string) {
      setAsking((all) => all.filter((a) => a.requestId !== requestId));
    },
    ended(sessionId: string) {
      setAsking((all) => all.filter((a) => a.sessionId !== sessionId));
    },
    dropAsking() {
      setAsking([]);
    },
    markRead,
    readSession: (sessionId: string) =>
      markRead(
        unread()
          .filter((entry) => entry.sessionId === sessionId)
          .map((entry) => entry.id),
      ),
    readAll: () => markRead(unread().map((entry) => entry.id)),
  };
}

export type Inbox = ReturnType<typeof createInbox>;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export function shortAgo(then: number, now: number) {
  const elapsed = Math.max(0, now - then);
  if (elapsed < MINUTE) return "Now";
  if (elapsed < HOUR) return `${Math.floor(elapsed / MINUTE)} min`;
  if (elapsed < DAY) return `${Math.floor(elapsed / HOUR)} h`;
  return `${Math.floor(elapsed / DAY)} d`;
}

export function waitedFor(then: number, now: number) {
  return now - then < MINUTE ? "Waiting" : `Waiting ${shortAgo(then, now)}`;
}

export function dayLabel(then: number, now: number) {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  if (then >= today.getTime()) return "Today";
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  return then >= yesterday.getTime() ? "Yesterday" : "Earlier";
}

export function byDay(entries: Entry[], now: number) {
  const groups: { label: string; entries: Entry[] }[] = [];
  for (const entry of entries) {
    const label = dayLabel(entry.createdAt, now);
    const group = groups.at(-1);
    if (group?.label === label) group.entries.push(entry);
    else groups.push({ label, entries: [entry] });
  }
  return groups;
}
