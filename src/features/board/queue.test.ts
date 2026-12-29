import { createSignal } from "solid-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionPhase } from "../session";
import type { PlanUsage } from "../session/protocol";
import type { UsageWait } from "../session/waits";
import type { Card } from "./cards";
import type { QueueSettings } from "./line";

interface Running {
  phase: SessionPhase;
  limit?: UsageWait;
}

const NOW = Date.now();
const LATER = NOW + 60 * 60_000;
const [sessions, setSessions] = createSignal<Record<string, Running>>({});
const [usage, setUsage] = createSignal<PlanUsage | null>(null);
const [settings, setSettings] = createSignal<QueueSettings>({ atOnce: 2, starting: true });
const [time, setTime] = createSignal(NOW);
const [projectModel, setProjectModel] = createSignal<string | null>(null);
let line: number[] = [];

vi.mock("@tauri-apps/api/core", () => ({
  invoke: async () => line.map((id) => ({ card: { id } as Card, project: "C:\\app" })),
}));
vi.mock("../../core", () => ({ storedSettings: () => ({ value: settings, update: () => {} }) }));
vi.mock("../session", () => ({
  sessionIds: () => Object.keys(sessions()),
  sessionPhaseOf: (id: string) => sessions()[id].phase,
  sessionLimit: (id: string) => sessions()[id].limit ?? null,
  projectSettings: { of: () => ({ model: projectModel() }) },
  modelId: (chosen: string | null) => chosen ?? "claude-opus-4-8",
}));
vi.mock("../accounts/store", () => ({
  claudeAccounts: { inUse: () => "main", ofSession: (id: string) => (id.startsWith("other") ? "work" : "main") },
}));
vi.mock("../usage", () => ({ plan: { usage, now: time } }));
vi.mock("./clock", () => ({ now: () => 0 }));
vi.mock("./gate", () => ({ gate: { cards: () => [] } }));
vi.mock("./cards", () => ({ board: { project: () => "C:\\app" } }));

const { queue } = await import("./queue");

const working: Running = { phase: { kind: "running" } };
const waiting = (until: number, held = false): Running => ({
  ...working,
  limit: { kind: "limit", limit: "five_hour", until, ended: true, held },
});
const limitAt = (id: string) => ({
  plan: "Max",
  limits: [{ id, label: id, percent: 100, resetsAt: new Date(LATER).toISOString() }],
});
const next = () => queue.next()?.card.id ?? null;

describe("queue", () => {
  beforeEach(async () => {
    setSessions({});
    setUsage(null);
    setSettings({ atOnce: 2, starting: true });
    setTime(NOW);
    queue.dismissGoingOn();
    line = [1, 2, 3];
    await queue.refresh();
  });

  it("starts the next card only while there's room", () => {
    expect(next()).toBe(1);
    setSessions({ a: working, b: working });
    expect(next()).toBeNull();
    setSessions({ a: working, b: { phase: { kind: "permission", detail: "" } } });
    expect(next()).toBe(1);
    setSettings({ atOnce: null, starting: true });
    setSessions({ a: working, b: working, c: working });
    expect(next()).toBe(1);
  });

  it("counts a card being started, and forgets it once it left the line", async () => {
    queue.launch(1, "a");
    expect(queue.running()).toBe(1);
    expect(next()).toBe(2);
    queue.launch(2, "b");
    expect(next()).toBeNull();
    line = [2, 3];
    queue.launched(1);
    expect(next()).toBe(3);
    queue.launched(2);
  });

  it("starts nothing while paused", () => {
    setSettings({ atOnce: 2, starting: false });
    expect(next()).toBeNull();
  });

  it("waits out a plan limit, then lets the sessions it stopped go first", () => {
    setUsage(limitAt("five_hour"));
    setSessions({ a: waiting(LATER) });
    expect(next()).toBeNull();
    expect(queue.goingOn()).toBeNull();

    setTime(LATER + 1);
    expect(next()).toBeNull();
    expect(queue.goingOn()).toEqual({ carryOn: 1, inLine: 3 });
    setSessions({ a: working });
    expect(next()).toBe(1);
    setSessions({ a: waiting(LATER, true) });
    expect(next()).toBe(1);
  });

  it("holds a card by the model it runs on", () => {
    setUsage(limitAt("seven_day_opus"));
    expect(queue.holdOn({ id: 1, model: null } as Card)).not.toBeNull();
    expect(queue.holdOn({ id: 1, model: "claude-haiku-5-5" } as Card)).toBeNull();
    setProjectModel("claude-haiku-5-5");
    expect(queue.holdOn({ id: 1, model: null } as Card)).toBeNull();
    setProjectModel(null);
  });

  it("isn't held by a limit for another model, or one you pay to go past", () => {
    setUsage(limitAt("seven_day_sonnet"));
    expect(next()).toBe(1);
    setUsage(limitAt("seven_day_opus"));
    expect(next()).toBeNull();
    queue.setPaidUsage(true);
    expect(next()).toBe(1);
    queue.setPaidUsage(false);
  });

  it("doesn't try a skipped card again", async () => {
    queue.skip(1);
    await queue.refresh();
    expect(next()).toBe(2);
  });
});
