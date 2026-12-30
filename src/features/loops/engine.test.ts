import { beforeEach, describe, expect, it } from "vitest";
import type { SessionPhase } from "../session";
import { createEngine, type LoopHost, type Waiting } from "./engine";
import type { Item, Listed, OpenPass, Pass } from "./loops";

const MINUTE = 60_000;
const FOLDER = "C:\\work";
const item = (id: string): Item => ({ id, title: `Issue ${id}`, why: "New" });
const settled = () => new Promise((resolve) => setTimeout(resolve));

function setup(more: Partial<Listed> = {}) {
  const loop: Listed = {
    name: "Triage",
    prompt: "Look at {id}",
    check: "node check.js",
    every: 10,
    session: "new",
    atOnce: 1,
    worktree: true,
    needs: [],
    allowed: true,
    allowedBefore: null,
    on: true,
    nextAt: 0,
    sessionId: null,
    note: null,
    strikes: 0,
    notes: "",
    spentToday: 0,
    ...more,
  };
  const seen = {
    now: new Date("2026-03-02T10:00:00").getTime(),
    work: [] as Item[],
    again: null as number | null,
    checkFails: "",
    startFails: "",
    plan: null as number | null,
    checks: 0,
    idle: 0,
    started: [] as { sessionId: string; title: string; prompt: string }[],
    told: [] as [string, string][],
    phases: new Map<string, SessionPhase>(),
    costs: new Map<string, number>(),
    usable: null as number | null,
    passes: [] as Pass[],
    changes: [] as unknown[],
    stuck: [] as string[],
    ranOut: [] as string[],
    waiting: [] as Waiting[],
    asleep: new Set<string>(),
  };
  const host: LoopHost = {
    now: () => seen.now,
    projects: async () => (loop.on ? [FOLDER] : []),
    loops: async () => [{ ...loop }],
    async check() {
      seen.checks++;
      if (seen.checkFails) throw new Error(seen.checkFails);
      return { work: seen.work, checkAgainIn: seen.again };
    },
    passes: async () => [...seen.passes].reverse(),
    openPasses: async () =>
      seen.passes
        .filter(({ endedAt }) => endedAt === null)
        .map((pass): OpenPass => ({ ...pass, folder: FOLDER, loop: loop.name })),
    async startPass(_, __, found, title, sessionId) {
      const id = seen.passes.length + 1;
      const itemId = found?.id ?? null;
      const blank = { summary: "", outcome: null, costUsd: 0, at: seen.now, endedAt: null };
      seen.passes.push({ id, kind: "work", itemId, title, sessionId, ...blank });
      return id;
    },
    async finishPass(id, outcome, summary, costUsd) {
      Object.assign(seen.passes[id - 1], { outcome, summary, costUsd, endedAt: seen.now });
    },
    foundNothing: async () => void seen.idle++,
    save: async (_, __, progress) => void Object.assign(loop, progress),
    saveNotes: async (_, __, notes) => void (loop.notes = notes),
    addChanges: async (_, __, ___, changes) => void seen.changes.push(...changes),
    async start(_, __, sessionId, title, prompt) {
      if (seen.startFails) throw new Error(seen.startFails);
      seen.started.push({ sessionId, title, prompt });
      seen.phases.set(sessionId, { kind: "running" });
    },
    async tell(sessionId, prompt) {
      seen.told.push([sessionId, prompt]);
      seen.phases.set(sessionId, { kind: "running" });
    },
    costIfUsable: async () => seen.usable,
    phase: (id) => seen.phases.get(id) ?? null,
    sleeping: (id) => seen.asleep.has(id),
    cost: (id) => seen.costs.get(id) ?? 0,
    planUntil: () => seen.plan,
    stuck: (_, __, note) => seen.stuck.push(note),
    ranOut: (_, __, need) => seen.ranOut.push(need),
    changed: () => {},
    live: { open: () => {}, checking: () => {}, waiting: (_, items) => (seen.waiting = items) },
  };
  let engine = createEngine(host);
  const look = async (minutes = 0) => {
    seen.now += minutes * MINUTE;
    await engine.look();
    await settled();
  };
  const end = (index: number, phase: SessionPhase = { kind: "done" }) =>
    seen.phases.set(seen.started[index].sessionId, phase);
  const restart = () => {
    seen.phases.clear();
    engine = createEngine(host);
  };
  return { loop, seen, look, end, restart, engine: () => engine };
}

let app: ReturnType<typeof setup>;
beforeEach(() => (app = setup()));

describe("a loop with a check", () => {
  it("costs nothing while there is nothing to do", async () => {
    await app.look();
    await app.look(5);
    await app.look(5);
    expect([app.seen.checks, app.seen.idle, app.seen.started.length]).toEqual([2, 2, 0]);
  });

  it("checks sooner when the check says so", async () => {
    app.seen.again = 60;
    await app.look();
    await app.look(1);
    expect(app.seen.checks).toBe(2);
  });

  it("works through what it finds, one at a time", async () => {
    app.seen.work = [item("1"), item("2")];
    await app.look();
    expect(app.seen.started.map(({ title }) => title)).toEqual(["Issue 1"]);
    expect(app.seen.started[0].prompt).toContain("Look at 1");
    expect(app.seen.waiting.map(({ id }) => id)).toEqual(["2"]);
    await app.look(30);
    expect(app.seen.started).toHaveLength(1);

    app.end(0);
    app.seen.costs.set(app.seen.started[0].sessionId, 0.4);
    await app.look();
    expect(app.seen.passes[0]).toMatchObject({ outcome: "done", costUsd: 0.4 });
    expect(app.seen.started.map(({ title }) => title)).toEqual(["Issue 1", "Issue 2"]);
  });

  it("starts as many as it may", async () => {
    app = setup({ atOnce: 2 });
    app.seen.work = [item("1"), item("2"), item("3")];
    await app.look();
    expect(app.seen.started).toHaveLength(2);
  });

  it("doesn't take the same thing over and over", async () => {
    app.seen.work = [item("1")];
    for (let turn = 0; turn < 12; turn++) {
      await app.look(11);
      app.seen.started.forEach((_, index) => app.end(index));
    }
    expect(app.seen.started).toHaveLength(3);
    expect(app.seen.waiting[0].skipped).toBe("tries");
  });

  it("starts nothing when it was paused while it checked", async () => {
    app.seen.work = [item("1")];
    const looking = app.engine().look();
    app.loop.on = false;
    await looking;
    await settled();
    expect(app.seen.started).toEqual([]);
  });

  it("stops after three failed checks, and tries again when asked", async () => {
    app.seen.checkFails = "The check failed with code 4.";
    for (let turn = 0; turn < 6; turn++) await app.look(10);
    expect([app.seen.checks, app.seen.stuck]).toEqual([3, ["The check failed with code 4."]]);
    app.seen.checkFails = "";
    await app.engine().checkNow(FOLDER, "triage");
    expect(app.loop).toMatchObject({ strikes: 0, note: null });
  });

  it("stops after Claude failed three times, also when the checks go well", async () => {
    app.seen.work = ["1", "2", "3", "4", "5"].map(item);
    await app.look();
    for (let turn = 0; turn < 5; turn++) {
      app.seen.started.forEach((_, index) => app.end(index, { kind: "failed", detail: "No connection" }));
      await app.look(1);
    }
    expect(app.seen.started).toHaveLength(3);
    expect(app.loop).toMatchObject({ strikes: 3, note: "Claude couldn't finish: No connection" });
  });

  it("notes a session that couldn't start", async () => {
    app.seen.work = [item("1")];
    app.seen.startFails = "No worktree";
    await app.look();
    expect(app.seen.passes[0]).toMatchObject({ outcome: "failed", summary: "No worktree" });
  });
});

describe("what holds a loop back", () => {
  it.each<[string, Partial<Listed>]>([
    ["not allowed", { allowed: false }],
    ["outside its hours", { hours: { from: "12:00", to: "13:00" } }],
    ["over its budget", { budgetPerDay: 5, spentToday: 5 }],
    ["without its sign-in", { needs: [{ name: "Sign-in", lastsHours: 8, renewedAt: null }] }],
  ])("%s", async (_, more) => {
    app = setup(more);
    await app.look();
    expect(app.seen.checks).toBe(0);
  });

  it("says once that something ran out", async () => {
    const need = { name: "Sign-in", lastsHours: 1, renewedAt: app.seen.now };
    app = setup({ needs: [need] });
    for (const minutes of [0, 59, 1, 10]) await app.look(minutes);
    expect(app.seen.ranOut).toEqual(["Sign-in"]);
    need.renewedAt = app.seen.now;
    for (const minutes of [0, 60]) await app.look(minutes);
    expect(app.seen.ranOut).toEqual(["Sign-in", "Sign-in"]);
  });

  it("leaves the end of the plan to you, unless you ask", async () => {
    app.seen.plan = app.seen.now + MINUTE;
    app.seen.work = [item("1")];
    await app.look();
    expect(app.seen.checks).toBe(0);
    await app.engine().checkNow(FOLDER, "Triage");
    expect(app.seen.started).toHaveLength(1);
  });

  it("keeps to the budget also when asked", async () => {
    app = setup({ budgetPerDay: 5, spentToday: 5 });
    await expect(app.engine().checkNow(FOLDER, "Triage")).rejects.toThrow("budget");
  });
});

describe("a loop without a check", () => {
  it("starts each time, counted from when the last one ended", async () => {
    app = setup({ check: undefined });
    await app.look();
    await app.look(30);
    expect(app.seen.started).toHaveLength(1);
    app.end(0);
    await app.look();
    await app.look(9);
    expect(app.seen.started).toHaveLength(1);
    await app.look(1);
    expect(app.seen.started).toHaveLength(2);
  });

  it("goes on in the same session, and counts only what is new", async () => {
    app = setup({ check: undefined, session: "same" });
    await app.look();
    const { sessionId } = app.seen.started[0];
    expect(app.loop.sessionId).toBe(sessionId);
    app.end(0);
    await app.look();
    app.seen.usable = 2;
    await app.look(10);
    expect(app.seen.told.map(([id]) => id)).toEqual([sessionId]);
    app.seen.costs.set(sessionId, 2.5);
    app.end(0);
    await app.look();
    expect(app.seen.passes[1].costUsd).toBe(0.5);
  });

  it("starts a new one when the old one is gone", async () => {
    app = setup({ check: undefined, session: "same", sessionId: "gone" });
    await app.look();
    expect(app.seen.told).toEqual([]);
    expect(app.loop.sessionId).toBe(app.seen.started[0].sessionId);
  });
});

it("keeps what Claude reports", async () => {
  app.seen.work = [item("1")];
  await app.look();
  const { sessionId } = app.seen.started[0];
  const change = { what: "Closed 1", where: "GitHub", link: null };
  await app.engine().report(sessionId, { summary: "Labeled it", changes: [change], notes: "Port 4" });
  await app.engine().report("another", { summary: "x", changes: [change] });
  app.end(0);
  await app.look();
  expect(app.seen.passes[0].summary).toBe("Labeled it");
  expect([app.seen.changes, app.loop.notes]).toEqual([[change], "Port 4"]);
});

describe("after a restart", () => {
  beforeEach(async () => {
    app.seen.work = [item("1")];
    await app.look();
    app.restart();
  });

  it("goes on with what it was working on", async () => {
    await app.look();
    expect(app.seen.told[0][0]).toBe(app.seen.started[0].sessionId);
    expect(app.seen.started).toHaveLength(1);
    expect(app.seen.passes[0].endedAt).toBeNull();
  });

  it("leaves a session that wakes by itself", async () => {
    app.seen.asleep.add(app.seen.started[0].sessionId);
    await app.look();
    expect([app.seen.told, app.seen.passes[0].endedAt]).toEqual([[], null]);
  });

  it("closes the work of a loop that was turned off", async () => {
    app.loop.on = false;
    await app.look();
    expect(app.seen.told).toEqual([]);
    expect(app.seen.passes[0].outcome).toBe("stopped");
  });
});
