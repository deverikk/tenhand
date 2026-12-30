import { describe, expect, it } from "vitest";
import { problemsOf, toDraft, toLoop } from "./draft";
import {
  holdOn,
  needsYou,
  opensAt,
  promptFor,
  rowsOf,
  skips,
  stateOf,
  type Listed,
  type Live,
  type OpenPass,
  type Pass,
} from "./loops";
import { readReport } from "./report";

const at = (time: string) => new Date(`2026-03-02T${time}:00`).getTime();
const NOW = at("10:00");
const MINUTE = 60_000;

const loop = (more: Partial<Listed> = {}): Listed => ({
  name: "Triage",
  prompt: "Look at it",
  every: 10,
  session: "new",
  atOnce: 1,
  worktree: true,
  needs: [],
  allowed: true,
  allowedBefore: null,
  on: true,
  nextAt: NOW + 5 * MINUTE,
  sessionId: null,
  note: null,
  strikes: 0,
  notes: "",
  spentToday: 0,
  ...more,
});
const pass = (more: Partial<Pass> = {}): Pass => ({
  id: 1,
  kind: "work",
  itemId: "7",
  title: "7 Login",
  summary: "",
  sessionId: "s",
  outcome: "done",
  costUsd: 0,
  at: NOW - 30 * MINUTE,
  endedAt: NOW - 20 * MINUTE,
  ...more,
});
const live = (more: Partial<Live> = {}): Live => ({
  now: NOW,
  open: [],
  checking: false,
  asks: () => false,
  planUntil: null,
  ...more,
});
const openPass = { ...pass({ endedAt: null, outcome: null }), folder: "C:\\a", loop: "Triage" } as OpenPass;

describe("hours", () => {
  it("knows when a day's hours begin", () => {
    const hours = { from: "07:00", to: "17:00" };
    expect(opensAt(undefined, NOW)).toBeNull();
    expect(opensAt(hours, at("07:00"))).toBeNull();
    expect(opensAt(hours, at("06:59"))).toBe(at("07:00"));
    expect(opensAt(hours, at("17:00"))).toBe(new Date("2026-03-03T07:00:00").getTime());
  });

  it("can run over midnight", () => {
    const hours = { from: "22:00", to: "06:00" };
    expect(opensAt(hours, at("23:30"))).toBeNull();
    expect(opensAt(hours, at("05:00"))).toBeNull();
    expect(opensAt(hours, NOW)).toBe(at("22:00"));
  });
});

describe("what a loop is doing", () => {
  it("says what holds it, the most pressing first", () => {
    const need = { name: "Sign-in", lastsHours: 1, renewedAt: NOW - 61 * MINUTE };
    const all = { strikes: 3, needs: [need], budgetPerDay: 5, spentToday: 5, hours: { from: "12:00", to: "13:00" } };
    expect(holdOn(loop(all), NOW, NOW)?.kind).toBe("stuck");
    expect(holdOn(loop({ ...all, strikes: 0 }), NOW, NOW)?.kind).toBe("need");
    expect(holdOn(loop({ ...all, strikes: 0, needs: [] }), NOW, NOW)?.kind).toBe("budget");
    expect(holdOn(loop({ hours: all.hours }), NOW, NOW)?.kind).toBe("hours");
    expect(holdOn(loop(), NOW, NOW)?.kind).toBe("plan");
    expect(holdOn(loop(), NOW, null)).toBeNull();
  });

  it("asks for you only when it can't go on without you", () => {
    const kind = (one: Listed, now = live()) => [stateOf(one, now).kind, needsYou(stateOf(one, now), one)];
    expect(kind(loop())).toEqual(["sleeping", false]);
    expect(kind(loop(), live({ open: [openPass] }))).toEqual(["working", false]);
    expect(kind(loop(), live({ open: [openPass], asks: () => true }))).toEqual(["asks", true]);
    expect(kind(loop({ on: false }))).toEqual(["off", false]);
    expect(kind(loop({ allowed: false, on: false }))).toEqual(["allow", false]);
    expect(kind(loop({ allowed: false, allowedBefore: { prompt: "Old" } }))).toEqual(["allow", true]);
  });
});

describe("work that comes back", () => {
  it("is left alone for a while, and after three tries for the day", () => {
    const tried = (...minutes: number[]) => minutes.map((ago) => pass({ endedAt: NOW - ago * MINUTE }));
    expect(skips("7", [], NOW, 10)).toBeNull();
    expect(skips("7", [pass({ endedAt: null })], NOW, 10)).toBe("working");
    expect(skips("7", tried(5), NOW, 10)).toBe("again");
    expect(skips("7", tried(15, 40), NOW, 10)).toBeNull();
    expect(skips("7", tried(15, 40, 80), NOW, 10)).toBe("tries");
    expect(skips("7", tried(15, 40, 25 * 60), NOW, 10)).toBeNull();
    expect(skips("8", tried(5), NOW, 10)).toBeNull();
  });
});

describe("the prompt", () => {
  const item = { id: "7", title: "Login $& fails", why: "New" };

  it("fills in the item, and adds it when the words leave it out", () => {
    const filled = promptFor({ prompt: "Fix {id}: {title}. Not {else}.", notes: "" }, item);
    expect(filled).toContain("Fix 7: Login $& fails. Not {else}.");
    expect(filled).not.toContain("The work:");
    expect(promptFor({ prompt: "Fix it", notes: "" }, item)).toContain("The work: #7 Login $& fails\nWhy now: New");
  });

  it("passes on what earlier sessions noted", () => {
    expect(promptFor({ prompt: "Go", notes: " Use port 4 " }, null)).toContain("loop:\nUse port 4\n");
    expect(promptFor({ prompt: "Go", notes: " " }, null)).not.toContain("Notes");
  });
});

it("folds the checks that found nothing", () => {
  const idle = (id: number) => pass({ id, kind: "idle" });
  const rows = rowsOf([idle(5), idle(4), pass({ id: 3 }), idle(2)]);
  expect(rows.map((row) => (row.kind === "idle" ? row.passes.length : "work"))).toEqual([2, "work", 1]);
});

it("reads a report, leaving out what makes no sense", () => {
  expect(readReport({ summary: " " })).toBeNull();
  expect(readReport({ summary: "Done", changes: [null, { where: "GitHub" }, { what: "Closed 7" }] })).toEqual({
    summary: "Done",
    changes: [{ what: "Closed 7", where: "", link: null }],
  });
  expect(readReport({ summary: "Done", changes: "x", notes: "" })?.notes).toBe("");
});

describe("the dialog", () => {
  const filled = { ...toDraft(null), name: "Triage", prompt: "Look" };

  it("keeps a loop as it was", () => {
    const hours = { from: "07:00", to: "17:00" };
    const saved = loop({ check: "node a.js", hours, budgetPerDay: 2.5, effort: "high", atOnce: 3 });
    const { needs, ...edited } = toLoop(toDraft(saved));
    expect(saved).toMatchObject(edited);
    expect(needs).toEqual([]);
  });

  it("reads times and amounts as people write them", () => {
    const draft = { ...filled, limited: true, from: "7:00", to: "17.30", budget: "2,5" };
    expect(problemsOf(draft, [])).toEqual({});
    expect(toLoop(draft)).toMatchObject({ hours: { from: "07:00", to: "17:30" }, budgetPerDay: 2.5 });
  });

  it("points out what is wrong", () => {
    expect(problemsOf(filled, ["triage"]).name?.text).toContain("already");
    const wrong = { limited: true, from: "25:00", every: "0", budget: "-1", atOnce: "9" };
    const needs = [{ name: "Sign-in", hours: "" }];
    expect(Object.keys(problemsOf({ ...filled, ...wrong, needs }, [])).sort()).toEqual(
      ["atOnce", "budget", "every", "hours", "needs"].sort(),
    );
    expect(problemsOf({ ...filled, session: "same", atOnce: "9" }, [])).toEqual({});
  });
});
