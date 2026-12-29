import { beforeEach, describe, expect, it } from "vitest";
import {
  archivedOn,
  archivedText,
  isQuiet,
  mergedSincePickedUp,
  parseArchiveSettings,
  pickDue,
  reasonText,
  type ArchiveSettings,
} from "./archive";
import { createAutoArchive } from "./autoArchive";
import { keepUnchanged, type SessionSummary } from "./history";
import type { MarkState, SessionPull } from "./pullMarks";

const DAY = 24 * 60 * 60_000;
const NOW = Date.parse("2026-12-23T12:00:00Z");

const session = (id: string, change: Partial<SessionSummary> = {}): SessionSummary => ({
  id,
  title: `Session ${id}`,
  folder: "C:\\code",
  worktree: null,
  branch: null,
  parent: null,
  port: null,
  outcome: "completed",
  limitReached: false,
  onBoard: false,
  pinned: false,
  unread: false,
  group: null,
  archivedAt: null,
  pickedUpAt: null,
  createdAt: 0,
  updatedAt: NOW,
  costUsd: 0,
  ...change,
});
const old = (id: string, change: Partial<SessionSummary> = {}) => session(id, { updatedAt: NOW - 20 * DAY, ...change });

const pull = (state: MarkState | null, at = NOW): SessionPull => ({
  sessionId: "a",
  repo: "me/code",
  number: 1,
  mark: state && {
    title: "",
    state,
    failed: 0,
    running: 0,
    checks: 0,
    failedNames: [],
    at: new Date(at).toISOString(),
  },
  checkedAt: null,
});

const settings = (change: Partial<ArchiveSettings> = {}): ArchiveSettings => ({
  ...parseArchiveSettings(null, NOW - 5 * DAY),
  ...change,
});

describe("parseArchiveSettings", () => {
  it("starts with both on, asks first, and counts merges from now", () => {
    expect(parseArchiveSettings(null, NOW)).toEqual({
      afterMerge: true,
      mergedSince: NOW,
      quietDays: 14,
      agreed: false,
      tell: true,
    });
  });

  it("keeps stored choices and replaces damaged ones", () => {
    const stored = { afterMerge: false, mergedSince: 5, quietDays: 0, agreed: true, tell: false };
    expect(parseArchiveSettings(JSON.stringify(stored), NOW)).toEqual(stored);
    expect(parseArchiveSettings('{"quietDays":3,"agreed":"yes"}', NOW)).toEqual(parseArchiveSettings(null, NOW));
    expect(parseArchiveSettings("{broken", NOW).quietDays).toBe(14);
  });
});

describe("what is due", () => {
  it("counts quiet days from the last message, or from when it was brought back", () => {
    expect(isQuiet(session("a", { updatedAt: NOW - 14 * DAY }), 14, NOW)).toBe(true);
    expect(isQuiet(session("a", { updatedAt: NOW - 14 * DAY + 1 }), 14, NOW)).toBe(false);
    expect(isQuiet(old("a", { pickedUpAt: NOW - DAY }), 14, NOW)).toBe(false);
    expect(isQuiet(session("a", { updatedAt: 0 }), 0, NOW)).toBe(false);
  });

  it("wants every pull request done and one merged since the last prompt", () => {
    const merged = (pulls: SessionPull[], change = {}, since = 0) =>
      mergedSincePickedUp(session("a", change), pulls, since);
    expect(merged([])).toBe(false);
    expect(merged([pull("merged")])).toBe(true);
    expect(merged([pull("merged"), pull("closed")])).toBe(true);
    expect(merged([pull("closed")])).toBe(false);
    expect(merged([pull("merged"), pull("open")])).toBe(false);
    expect(merged([pull("merged"), pull(null)])).toBe(false);
    expect(merged([pull("merged")], { pickedUpAt: NOW + 1 })).toBe(false);
    expect(merged([pull("merged")], {}, NOW)).toBe(false);
  });

  it("leaves out pinned, unread, archived and used sessions", () => {
    const sessions = [
      old("quiet"),
      old("pinned", { pinned: true }),
      old("unread", { unread: true }),
      old("gone", { archivedAt: 1 }),
      old("used"),
      session("merged"),
      session("new"),
    ];
    const pullsOf = (id: string) => (id === "merged" ? [pull("merged")] : []);
    const due = (change = {}) => pickDue(sessions, settings(change), NOW, pullsOf, (id) => id === "used");
    expect(due()).toEqual({ merged: ["merged"], quiet: ["quiet"] });
    expect(due({ afterMerge: false, quietDays: 0 })).toEqual({ merged: [], quiet: [] });
  });
});

describe("texts", () => {
  it("names one session and counts several", () => {
    expect(archivedText([session("a")])).toBe("Archived “Session a”");
    expect(archivedText([session("a"), session("b")])).toBe("2 sessions archived");
  });

  it("says why", () => {
    expect(reasonText({ merged: ["a"], quiet: [] }, 14)).toBe("Its pull request merged");
    expect(reasonText({ merged: ["a"], quiet: ["b"] }, 14)).toBe("Pull request merged · Quiet for 14 days");
  });

  it("dates archived sessions", () => {
    const at = (month: number, year = 2026) => new Date(year, month, 3).getTime();
    expect(archivedOn(NOW - 1000, NOW)).toBe("Today");
    expect(archivedOn(at(10), NOW)).not.toContain("2026");
    expect(archivedOn(at(10, 2025), NOW)).toContain("2025");
  });
});

describe("keepUnchanged", () => {
  it("keeps the objects of sessions that stayed the same", () => {
    const before = [session("a"), session("b")];
    const after = keepUnchanged(before, [session("b"), session("a", { unread: true }), session("c")]);
    expect(after[0]).toBe(before[1]);
    expect(after.map(({ id, unread }) => [id, unread])).toEqual([
      ["b", false],
      ["a", true],
      ["c", false],
    ]);
  });
});

describe("archiving by itself", () => {
  let current: ArchiveSettings;
  let sessions: SessionSummary[];
  let used: Set<string>;
  let blocked: Set<string>;
  let told: string[][];
  let auto: ReturnType<typeof createAutoArchive>;

  beforeEach(() => {
    current = settings();
    sessions = [old("a"), old("b"), session("m")];
    used = new Set();
    blocked = new Set();
    told = [];
    auto = createAutoArchive({
      settings: () => current,
      update: (changes) => void (current = { ...current, ...changes }),
      sessions: async () => sessions,
      pullsOf: (id) => (id === "m" ? [pull("merged")] : []),
      inUse: (id) => used.has(id),
      archivable: async (ids) => ids.filter((id) => !blocked.has(id)),
      async archive(ids) {
        sessions = sessions.map((each) => (ids.includes(each.id) ? { ...each, archivedAt: NOW } : each));
        return ids;
      },
      tell: (archived) => void told.push(archived.map(({ id }) => id)),
      now: () => NOW,
    });
  });

  it("asks once before it archives quiet sessions", async () => {
    await auto.run();
    expect(told).toEqual([["m"]]);
    expect(auto.asking()).toEqual(["a", "b"]);
    await auto.agree();
    expect(auto.asking()).toEqual([]);
    expect(told).toEqual([["m"], ["a", "b"]]);
    sessions = [...sessions, old("c")];
    await auto.run();
    expect(told[2]).toEqual(["c"]);
  });

  it("stops for good when you decline", async () => {
    await auto.run();
    auto.decline();
    await auto.run();
    expect(auto.asking()).toEqual([]);
    expect(sessions.filter(({ archivedAt }) => archivedAt).map(({ id }) => id)).toEqual(["m"]);
  });

  it("leaves out what the database, git or you hold on to", async () => {
    current = settings({ agreed: true });
    blocked.add("a");
    used.add("b");
    await auto.run();
    expect(told).toEqual([["m"]]);
  });

  it("goes on after a failure", async () => {
    const list = sessions;
    sessions = undefined as unknown as SessionSummary[];
    await auto.run();
    sessions = list;
    await auto.run();
    expect(told).toEqual([["m"]]);
  });
});
