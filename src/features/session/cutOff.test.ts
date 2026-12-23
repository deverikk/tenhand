import { beforeEach, describe, expect, it, vi } from "vitest";
import { commands, events } from "../../core";
import { closed, continueClosed, dismissClosed, loadCutOff } from "./cutOff";
import type { ChannelEvent, LoadHistory, StartSession } from "./feature";
import { runs } from "./runs";

const invoke = vi.hoisted(() => {
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
  return vi.fn();
});
vi.mock("@tauri-apps/api/core", () => ({ invoke, Channel: class {} }));

const calls: [string, unknown][] = [];
const opened = { folder: "C:\\app", cwd: "C:\\app\\wt", model: "opus", effort: "high", outcome: "failed" };
let sessions: Record<string, object>;

const started = () => calls.filter(([id]) => id === "session.start").map(([, args]) => args as StartSession);
const shown = () => calls.filter(([id]) => id === "session.show").map(([, args]) => args);

function answer(id: string, run: (args: never) => unknown) {
  commands.register({
    id,
    title: id,
    run: (args) => {
      calls.push([id, args]);
      return run(args as never);
    },
  });
}

answer("session.list", () => Object.keys(sessions).map((id) => ({ id, title: id })));
answer("session.open", ({ sessionId }: { sessionId: string }) => ({ ...opened, ...sessions[sessionId] }));
answer("session.start", () => undefined);
answer("session.show", () => undefined);
answer("session.loadHistory", ({ sessionId }: LoadHistory) => {
  const messages = [{ type: "user", uuid: "u1", message: { role: "user", content: "Fix it" } }];
  events.emit("sidecar.event", {
    type: "session.history",
    payload: { sessionId, messages },
  } as unknown as ChannelEvent);
});

const ids = () => closed().map((session) => session.id);

describe("sessions cut off by a crash", () => {
  beforeEach(() => {
    calls.length = 0;
    dismissClosed();
  });

  it("lists only the ones that were running", async () => {
    sessions = { a: {}, b: {}, c: {} };
    invoke.mockResolvedValueOnce(["a", "c", "deleted"]);
    await loadCutOff();
    expect(ids()).toEqual(["a", "c"]);
    expect(started()).toEqual([]);
  });

  it("goes on where one stopped, with its own folder and settings", async () => {
    sessions = { go: { cutOff: "crash" }, other: { cutOff: "crash" } };
    invoke.mockResolvedValueOnce(["go", "other"]);
    await loadCutOff();
    await continueClosed("go");
    expect(started()).toEqual([
      expect.objectContaining({ sessionId: "go", cwd: "C:\\app", resume: true, model: "opus", effort: "high" }),
    ]);
    expect(runs.running("go")).toBe(true);
    expect(ids()).toEqual(["other"]);

    await continueClosed("go");
    expect(started()).toHaveLength(1);
  });

  it("opens a session it can't carry on", async () => {
    sessions = { gone: { cutOff: "crash", worktreeGone: true }, done: { cutOff: null } };
    await continueClosed("gone");
    await continueClosed("done");
    expect(started()).toEqual([]);
    expect(shown()).toEqual([{ sessionId: "gone" }, { sessionId: "done" }]);
  });
});
