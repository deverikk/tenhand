import { describe, expect, it } from "vitest";
import { activity, askOf, boardOf, boardSummary, shortDuration } from "./dashboard";
import { newTurn, type Turn } from "./messages";
import type { SessionRun } from "./runs";

const run = (over: Partial<SessionRun> = {}): SessionRun => ({
  earlier: null,
  turns: [],
  hasHistory: false,
  folder: null,
  workingIn: "C:\\code\\app",
  elsewhere: null,
  mode: null,
  model: null,
  stopping: false,
  replied: false,
  tasks: [],
  permissions: [],
  answering: false,
  usage: null,
  notice: null,
  setup: null,
  wait: null,
  failure: null,
  retries: null,
  refused: null,
  hitLimit: false,
  limited: false,
  spent: 0,
  fast: null,
  filled: null,
  suggestion: null,
  ...over,
});

const turn = (over: Partial<Turn> = {}): Turn => ({ ...newTurn("Fix it"), ...over });

const request = (toolName: string, input: Record<string, unknown>) =>
  ({ sessionId: "s", requestId: "r", toolName, input }) as SessionRun["permissions"][number];

describe("boardOf", () => {
  it("puts each session on the board for its state", () => {
    expect(boardOf(undefined, true)).toBeNull();
    expect(boardOf(run({ turns: [turn()] }), false)).toBe("running");
    expect(boardOf(run({ turns: [turn()], permissions: [request("Bash", {})] }), false)).toBe("needs");
    expect(boardOf(run({ turns: [turn({ status: "failed" })] }), false)).toBe("stopped");
    expect(boardOf(run({ turns: [turn({ status: "done" })] }), true)).toBe("review");
    expect(boardOf(run({ turns: [turn({ status: "done" })] }), false)).toBeNull();
    expect(boardOf(run({ turns: [turn({ status: "stopped" })] }), true)).toBeNull();
  });
});

describe("activity", () => {
  it("says what a running session is doing", () => {
    const editing = turn({
      items: [{ kind: "tool", id: "t", name: "Edit", summary: "src/app.ts", status: "running", input: {} }],
    });
    expect(activity(run({ turns: [editing] }))).toEqual({ verb: "Editing", detail: "src/app.ts" });
    expect(activity(run({ turns: [turn({ streaming: "Sure" })] }))).toEqual({ verb: "Writing a reply", detail: "" });
    expect(activity(run({ turns: [turn()] })).verb).toBe("Working");
  });
});

describe("askOf", () => {
  it("shows what a waiting session asks for", () => {
    expect(askOf(run({ permissions: [request("Bash", { command: "npm test\nnpm run lint" })] }), "C:\\code")).toEqual({
      label: "Wants to run a command",
      preview: "npm test",
      approvable: true,
    });
    expect(askOf(run(), "C:\\code")).toBeNull();
    const script = { ...request("mcp__tenhand__preview_eval", { script: "a()" }), preview: "script" as const };
    expect(askOf(run({ permissions: [script] }), "C:\\code")).toMatchObject({ approvable: false });
  });
});

describe("labels", () => {
  it("keeps durations short", () => {
    expect(shortDuration(20_000)).toBe("<1 min");
    expect(shortDuration(12 * 60_000)).toBe("12 min");
    expect(shortDuration(65 * 60_000)).toBe("1 h");
  });

  it("sums up the boards", () => {
    expect(boardSummary({ needs: 1, running: 2, stopped: 1, review: 1 })).toBe(
      "2 running · 1 needs you · 1 stopped · 1 ready to review",
    );
    expect(boardSummary({ needs: 2, running: 0, stopped: 0, review: 0 })).toBe("2 need you");
    expect(boardSummary({ needs: 0, running: 0, stopped: 0, review: 0 })).toBe("Nothing running");
  });
});
