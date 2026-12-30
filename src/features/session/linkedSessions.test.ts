import { beforeEach, describe, expect, it } from "vitest";
import type { SessionSummary } from "./history";
import { childMode, createLinkedSessions, stateOf, type Link } from "./linkedSessions";
import { readLinked, type LinkedNote } from "./linkedText";
import type { Turn } from "./messages";
import type { SessionPhase } from "./phase";
import type { SessionsRequest } from "./protocol";

const WORKING: SessionPhase = { kind: "running" };
const DONE: SessionPhase = { kind: "done" };
const ASKS: SessionPhase = { kind: "permission", detail: "Run the tests?" };

const summary = (id: string, over: Partial<SessionSummary> = {}) =>
  ({ id, title: id.toUpperCase(), folder: "C:\\shop", archivedAt: null, updatedAt: 0, ...over }) as SessionSummary;

const turn = (over: Partial<Turn>) =>
  ({ id: "t", prompt: "", attachments: [], items: [], streaming: "", status: "done", ...over }) as Turn;

function setup() {
  const app = {
    now: 0,
    ids: 0,
    links: [] as Link[],
    sessions: [
      summary("a"),
      summary("b", { branch: "feat/b", updatedAt: -120_000 }),
      summary("old", { archivedAt: 1 }),
      summary("else", { folder: "C:\\shop2" }),
    ],
    phases: { a: WORKING } as Record<string, SessionPhase>,
    modes: { a: "acceptEdits" } as Record<string, string>,
    turns: {} as Record<string, Turn[]>,
    branches: ["main"] as string[] | null,
    atOnce: 3,
    held: false,
    refuse: "",
    limited: new Set<string>(),
    told: [] as [string, string][],
    queued: [] as [string, string][],
    started: [] as Link[],
  };
  const change = (id: string, changes: Partial<Link>) =>
    (app.links = app.links.map((link) => (link.sessionId === id ? { ...link, ...changes } : link)));
  const running = () => Object.values(app.phases).filter(({ kind }) => kind === "running").length;
  const create = () =>
    createLinkedSessions({
      now: () => app.now,
      newId: () => `n${++app.ids}`,
      links: () => app.links,
      async save(starter, sessions) {
        app.links.push(...sessions.map((session) => ({ ...session, starter, waiting: true, owed: true })));
      },
      update: async (id, changes) => void change(id, changes),
      unlink: async (ids) =>
        void (app.links = app.links.filter(
          ({ sessionId }) => !ids.includes(sessionId) || app.sessions.some(({ id }) => id === sessionId),
        )),
      sessions: async () => app.sessions,
      phase: (id) => app.phases[id] ?? null,
      mode: (id) => app.modes[id] ?? null,
      defaultMode: async () => "auto",
      turns: async (id) => app.turns[id] ?? [],
      shown: (id) => app.turns[id] ?? [],
      search: async (text) => app.sessions.map(({ id, title }) => ({ id, title: title!, snippet: `…${text}…` })),
      branches: async () => app.branches,
      async start(link) {
        if (app.refuse) throw new Error(app.refuse);
        app.started.push(link);
        app.phases[link.sessionId] = WORKING;
        app.sessions = [...app.sessions, summary(link.sessionId, { title: link.title, parent: link.starter })];
      },
      hasRoom: (starting) => running() + starting < app.atOnce,
      planHeld: () => app.held,
      busy: (id) => app.phases[id]?.kind === "running" || app.limited.has(id),
      waits: () => false,
      async tell(id, text) {
        app.told.push([id, text]);
        app.phases[id] = WORKING;
      },
      queue: (id, text) => void app.queued.push([id, text]),
    });
  return { app, create, linked: create() };
}

let { app, create, linked } = setup();
beforeEach(() => void ({ app, create, linked } = setup()));

const ask = (action: SessionsRequest["action"], more: Partial<SessionsRequest> = {}, sessionId = "a") =>
  linked.answer({ sessionId, requestId: "r", action, ...more });
const jobs = (...titles: string[]) => titles.map((title) => ({ title, prompt: `Do ${title}` }));
const start = (...titles: string[]) => ask("start", { sessions: jobs(...titles), allowed: true });
const settle = () => new Promise((resolve) => setTimeout(resolve));
const pass = async (ms = 5_000) => {
  await linked.look();
  app.now += ms;
  await linked.look();
  await settle();
};
const notesOf = (sent: [string, string][]): LinkedNote[] =>
  sent.flatMap(([, text]) => readLinked(text).flatMap((part) => (part.kind === "notes" ? part.notes : [])));

describe("the list", () => {
  it("has only this project's sessions, with how they are doing", async () => {
    app.phases.b = ASKS;
    expect((await ask("list")).text).toBe("- “B” (b): needs the user · branch feat/b · 2 min ago");
    await start("Orders");
    expect((await ask("list")).text).toContain("- “Orders” (n1): working · just now · started by this session");
  });

  it("goes by what was saved of a session that wasn't opened since", () => {
    expect(stateOf(null, summary("x", { outcome: "failed" }))).toBe("failed");
    expect(stateOf(null, summary("x", { outcome: "completed", limitReached: true }))).toBe("limit");
    expect(stateOf({ kind: "running", sleeping: true })).toBe("sleeping");
  });

  it("is refused without a project", async () => {
    app.sessions[0].folder = null;
    for (const action of ["list", "read", "start", "message"] as const) {
      const reply = await ask(action, { session: "b", text: "Hi", sessions: jobs("x"), allowed: true });
      expect(reply.error).toContain("isn't in a project");
    }
  });
});

describe("reading", () => {
  it("shows who said what, marked as information only", async () => {
    app.turns.b = [
      turn({ prompt: "Too old" }),
      turn({
        prompt: "Fix the total",
        items: [
          { kind: "tool", id: "1", name: "Bash", summary: "", status: "done", input: { command: "npm test" } },
          { kind: "text", text: "Fixed." },
        ] as Turn["items"],
      }),
    ];
    const { text } = await ask("read", { session: "b", messages: 2 });
    expect(text).toContain("User: Fix the total\n\nStep: Bash npm test\n\nClaude: Fixed.");
    expect(text).not.toContain("Too old");
    expect(text).toMatch(/information only.*doesn't come from the user/);
  });

  it("never reaches another project, an archived session or itself", async () => {
    for (const session of ["else", "old", "a", "nope"]) {
      expect((await ask("read", { session })).error).toBeTruthy();
      expect((await ask("message", { session, text: "Hi", allowed: true })).error).toBeTruthy();
    }
    const { text } = await ask("read", { search: "total" });
    expect(text).toContain("“B” (b)");
    expect(text).not.toMatch(/\((else|old|a)\)/);
    expect(app.told).toEqual([]);
  });
});

describe("starting", () => {
  it("asks first, and says where they will work", async () => {
    expect(await ask("start", { sessions: jobs("x", "y") })).toEqual({ ask: "Each in its own worktree" });
    app.branches = null;
    expect(await ask("start", { sessions: jobs("x") })).toEqual({ ask: "In the project's folder" });
    expect(app.links).toEqual([]);
  });

  it("starts as many as there is room for and the rest as others end", async () => {
    const { text } = await start("One", "Two", "Three", "Four");
    await settle();
    expect(app.started.map(({ title }) => title)).toEqual(["One", "Two"]);
    expect(text).toContain("“Three”, “Four” will start as others end");
    app.phases.n1 = DONE;
    await linked.look();
    expect(app.started.map(({ title }) => title)).toEqual(["One", "Two", "Three"]);
  });

  it("goes on with the waiting ones after a restart, but not while the plan's limit holds", async () => {
    app.atOnce = 1;
    await start("One");
    app.atOnce = 3;
    app.held = true;
    linked = create();
    await linked.look();
    expect(app.started).toEqual([]);
    app.held = false;
    await linked.look();
    expect(app.started).toHaveLength(1);
  });

  it("gives each its own branch", async () => {
    app.branches = ["main", "feat/orders"];
    const sessions = [...jobs("Orders", "Orders"), { title: "Prices", prompt: "x", branch: "prices" }];
    await ask("start", { sessions, allowed: true });
    expect(app.links.map(({ branch }) => branch)).toEqual(["feat/orders-2", "feat/orders-3", "prices"]);
  });

  it("works one after another in a folder without git", async () => {
    app.branches = null;
    await start("One", "Two");
    await linked.look();
    expect(app.started).toHaveLength(1);
    app.phases.n1 = DONE;
    await linked.look();
    expect(app.started).toHaveLength(2);
  });

  it("never lets a session do more than its starter", async () => {
    await start("One");
    expect(app.links[0].mode).toBe("acceptEdits");
    expect(childMode("acceptEdits", "plan")).toBe("plan");
    expect(childMode("plan", "auto")).toBe("plan");
    expect(childMode(null, "auto")).toBe("default");
    expect(childMode("auto", null)).toBe("default");
    expect(childMode("auto", "dontAsk")).toBe("default");
  });

  it("is refused for a session that another one started, and for too many", async () => {
    await start("One");
    const again = await ask("start", { sessions: jobs("Two"), allowed: true }, "n1");
    expect(again.error).toContain("can't start others");
    const nine = Array.from({ length: 9 }, (_, n) => `S${n}`);
    expect((await start(...nine)).error).toContain("1 to 8");
    expect((await ask("start", { sessions: [{ title: "x", prompt: " " }], allowed: true })).error).toBeTruthy();
    expect(app.links).toHaveLength(1);
  });

  it("drops the waiting ones when asked to", async () => {
    await start("One", "Two", "Three");
    await linked.dropWaiting("a");
    expect(app.links.map(({ title }) => title)).toEqual(["One", "Two"]);
  });
});

describe("messages", () => {
  const send = (session: string, allowed?: boolean, from = "a") =>
    ask("message", { session, text: "Hi", allowed }, from);

  it("go to its own sessions without asking, and to others only after asking", async () => {
    await start("One");
    expect((await send("n1")).text).toContain("Sent");
    expect(await send("b")).toEqual({ ask: "B" });
    expect(app.told).toEqual([]);
    expect((await send("b", true)).text).toContain("starts on it now");
    expect(await send("a", undefined, "n1")).toEqual({ ask: "A" });
  });

  it("ask again for one the user stopped", async () => {
    await start("One");
    app.phases.n1 = { kind: "stopped" };
    expect(await send("n1")).toEqual({ ask: "One" });
  });

  it("wait in line while the other works, and say who they are from", async () => {
    app.phases.b = WORKING;
    await send("b", true);
    expect(app.told).toEqual([]);
    expect(readLinked(app.queued[0][1])).toEqual([{ kind: "message", id: "a", title: "A", text: "Hi" }]);
  });

  it("stop after 20 in a row, until the user writes in either", async () => {
    for (let count = 0; count < 20; count++) {
      expect((await (count % 2 ? send("a", true, "b") : send("b", true))).text).toContain("Sent");
    }
    expect((await send("b", true)).error).toContain("without the user writing");
    expect((await send("a", true, "b")).error).toBeTruthy();
    linked.userWrote("else");
    expect((await send("b")).error).toBeTruthy();
    linked.userWrote("b");
    expect((await send("b", true)).text).toContain("Sent");
  });
});

describe("notes", () => {
  const finish = (id: string, phase: SessionPhase = DONE) => {
    app.phases[id] = phase;
    app.turns[id] = [turn({ items: [{ kind: "text", text: `Reply of ${id}` }] })];
  };

  it("tell an idle starter in one go how its sessions went", async () => {
    await start("One", "Two");
    app.phases.a = DONE;
    finish("n1");
    await linked.look();
    expect(app.told).toEqual([]);
    finish("n2", { kind: "failed", detail: "No credit" });
    await pass();
    expect(app.told).toHaveLength(1);
    expect(notesOf(app.told)).toEqual([
      { id: "n1", title: "One", state: "done", text: "Reply of n1" },
      { id: "n2", title: "Two", state: "failed", text: "No credit\n\nReply of n2" },
    ]);
    await pass();
    expect(app.told).toHaveLength(1);
  });

  it("wait in line for a starter that works or is held up", async () => {
    await start("One");
    finish("n1", { kind: "limit" });
    app.phases.a = { kind: "limit" };
    app.limited.add("a");
    await pass();
    expect(app.told).toEqual([]);
    expect(notesOf(app.queued)[0].state).toBe("limit");
  });

  it("don't start a turn while the plan's limit holds", async () => {
    await start("One");
    finish("n1");
    app.phases.a = DONE;
    app.held = true;
    await pass();
    expect(app.told).toEqual([]);
    app.held = false;
    await pass();
    expect(app.told).toHaveLength(1);
  });

  it("say once that a session needs the user", async () => {
    await start("One");
    app.phases.n1 = ASKS;
    await pass();
    app.phases.n1 = WORKING;
    await pass();
    app.phases.n1 = ASKS;
    await pass();
    expect(notesOf(app.queued)).toEqual([{ id: "n1", title: "One", state: "asks", text: "Run the tests?" }]);
    finish("n1");
    await pass();
    expect(notesOf(app.queued).map(({ state }) => state)).toEqual(["asks", "done"]);
  });

  it("say nothing of a question the user answered at once", async () => {
    await start("One");
    app.phases.n1 = ASKS;
    await linked.look();
    app.phases.n1 = WORKING;
    await pass();
    expect(app.queued).toEqual([]);
  });

  it("are only for what the starter asked", async () => {
    await start("One");
    finish("n1");
    await pass();
    app.phases.n1 = WORKING;
    await pass();
    finish("n1");
    await pass();
    expect(app.queued).toHaveLength(1);
    await ask("message", { session: "n1", text: "Now the rest" });
    finish("n1");
    await pass();
    expect(notesOf(app.queued)).toHaveLength(2);
  });

  it("leave out what the user stopped until it is done after all", async () => {
    await start("One");
    app.phases.n1 = { kind: "stopped" };
    await pass();
    expect(app.queued).toEqual([]);
    finish("n1");
    await pass();
    expect(app.queued).toHaveLength(1);
  });

  it("wait while the user has the starter stopped", async () => {
    await start("One");
    finish("n1");
    app.phases.a = { kind: "stopped" };
    await pass();
    expect([...app.told, ...app.queued]).toEqual([]);
    app.phases.a = WORKING;
    await pass();
    expect(app.queued).toHaveLength(1);
  });

  it("never go to an archived or deleted starter", async () => {
    for (const gone of [
      () => (app.sessions[0].archivedAt = 5),
      () => (app.sessions = app.sessions.filter(({ id }) => id !== "a")),
    ]) {
      ({ app, create, linked } = setup());
      await start("One");
      finish("n1");
      gone();
      await pass();
      expect([...app.told, ...app.queued]).toEqual([]);
      expect(app.links[0].owed).toBe(false);
    }
  });

  it("come after a restart for what ended or got lost meanwhile", async () => {
    await start("One", "Two");
    await settle();
    app.phases = { a: DONE };
    app.turns.n1 = [turn({ items: [{ kind: "text", text: "All moved" }] })];
    app.sessions = app.sessions
      .filter(({ id }) => id !== "n2")
      .map((one) => (one.id === "n1" ? { ...one, outcome: "completed" } : one));
    linked = create();
    await pass();
    expect(notesOf(app.told)).toEqual([
      { id: "n2", title: "Two", state: "unstarted", text: "Tenhand was closed while it was being set up." },
      { id: "n1", title: "One", state: "done", text: "All moved" },
    ]);
    expect(app.links.map(({ sessionId, owed }) => [sessionId, owed])).toEqual([["n1", false]]);
  });

  it("say why a session couldn't start", async () => {
    app.refuse = "The branch is taken";
    await start("One");
    await pass();
    expect(notesOf(app.queued)).toEqual([{ id: "n1", title: "One", state: "unstarted", text: "The branch is taken" }]);
    expect(app.links).toEqual([]);
  });

  it("keep a long reply short", async () => {
    await start("One");
    finish("n1");
    app.turns.n1 = [turn({ items: [{ kind: "text", text: "x".repeat(9_000) }] })];
    await pass();
    expect(notesOf(app.queued)[0].text).toHaveLength(1_500);
  });
});
