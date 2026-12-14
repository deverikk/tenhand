import { createRoot } from "solid-js";
import { describe, expect, it } from "vitest";
import { byDay, createInbox, shortAgo, type Asking, type Entry, type NewEntry } from "./inbox";

function memoryStore(saved: Entry[] = []) {
  let next = saved.length + 1;
  const reads: number[][] = [];
  return {
    reads,
    list: async () => saved,
    add: async (entry: NewEntry) => ({ ...entry, id: next++, createdAt: 0 }),
    read: async (ids: number[]) => void reads.push(ids),
  };
}

const entry = (id: number, sessionId: string, read = false): Entry => ({
  id,
  sessionId,
  kind: "finished",
  title: `${sessionId} finished`,
  body: "",
  createdAt: id,
  read,
});

const asking = (requestId: string, sessionId: string): Asking => ({
  requestId,
  sessionId,
  title: `${sessionId} needs your OK`,
  body: "",
  approvable: true,
  at: 0,
});

describe("inbox", () => {
  it("knows when loading finished or failed", async () => {
    const inbox = createRoot(() => createInbox({ ...memoryStore(), list: () => Promise.reject(new Error("locked")) }));
    await expect(inbox.load()).rejects.toThrow("locked");
    expect(inbox.loaded()).toBe(false);
    expect(inbox.loadError()).toBe("Error: locked");

    const working = createRoot(() => createInbox(memoryStore([entry(1, "a")])));
    await working.load();
    expect(working.loaded()).toBe(true);
    expect(working.loadError()).toBeNull();
  });

  it("counts unread entries and waiting requests", async () => {
    const inbox = createRoot(() => createInbox(memoryStore([entry(2, "b"), entry(1, "a", true)])));
    await inbox.load();
    inbox.ask(asking("r1", "c"));
    expect(inbox.count()).toBe(2);
  });

  it("puts a new entry on top", async () => {
    const inbox = createRoot(() => createInbox(memoryStore([entry(1, "a")])));
    await inbox.load();
    await inbox.add({ sessionId: "b", kind: "failed", title: "b failed", body: "", read: false });
    expect(inbox.entries().map((e) => e.title)).toEqual(["b failed", "a finished"]);
  });

  it("marks a session's entries read once you open it", async () => {
    const store = memoryStore([entry(3, "a"), entry(2, "b"), entry(1, "a")]);
    const inbox = createRoot(() => createInbox(store));
    await inbox.load();
    await inbox.readSession("a");
    expect(inbox.unread().map((e) => e.id)).toEqual([2]);
    expect(store.reads).toEqual([[3, 1]]);
  });

  it("marks everything read without asking the store twice", async () => {
    const store = memoryStore([entry(2, "a"), entry(1, "b")]);
    const inbox = createRoot(() => createInbox(store));
    await inbox.load();
    await inbox.readAll();
    await inbox.readAll();
    expect(store.reads).toEqual([[2, 1]]);
  });

  it("drops a request once it is answered, its run ends or the connection is lost", () => {
    const inbox = createRoot(() => createInbox(memoryStore()));
    inbox.ask(asking("r1", "a"));
    inbox.ask(asking("r2", "a"));
    inbox.ask(asking("r3", "b"));
    inbox.settled("r1");
    expect(inbox.asking().map((a) => a.requestId)).toEqual(["r2", "r3"]);
    inbox.ended("a");
    expect(inbox.asking().map((a) => a.requestId)).toEqual(["r3"]);
    inbox.dropAsking();
    expect(inbox.asking()).toEqual([]);
  });
});

describe("shortAgo", () => {
  it("reads like the design: Now, minutes, hours, days", () => {
    const now = 10 * 24 * 3_600_000;
    expect(shortAgo(now - 5_000, now)).toBe("Now");
    expect(shortAgo(now - 2 * 60_000, now)).toBe("2 min");
    expect(shortAgo(now - 3 * 3_600_000, now)).toBe("3 h");
    expect(shortAgo(now - 2 * 24 * 3_600_000, now)).toBe("2 d");
  });
});

describe("byDay", () => {
  it("groups newest-first entries under Today, Yesterday and Earlier", () => {
    const now = new Date(2026, 11, 11, 15, 0).getTime();
    const at = (day: number, hour: number) => new Date(2026, 11, day, hour).getTime();
    const entries = [at(11, 9), at(11, 1), at(10, 23), at(3, 12)].map((createdAt, i) => ({
      ...entry(i, "a"),
      createdAt,
    }));
    expect(byDay(entries, now).map((g) => [g.label, g.entries.length])).toEqual([
      ["Today", 2],
      ["Yesterday", 1],
      ["Earlier", 1],
    ]);
  });
});
