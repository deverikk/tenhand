import { describe, expect, it } from "vitest";
import { askOf } from "./dashboard";
import type { ChannelEvent } from "./feature";
import { createRuns } from "./runs";
import { runningSubagents, sessionPhase } from "./phase";

describe("sessionPhase", () => {
  it("follows a turn from start to finish", () => {
    const runs = createRuns();
    expect(sessionPhase(runs.get("a"))).toBeNull();
    runs.begin("a", "Add a tray icon", "C:/app");
    expect(sessionPhase(runs.get("a"))).toEqual({ kind: "starting" });
    runs.fail("a", "exited with code 1");
    expect(sessionPhase(runs.get("a"))).toEqual({ kind: "failed", detail: "exited with code 1" });
  });
});

describe("a question", () => {
  it("shows the question instead of asking for approval", () => {
    const runs = createRuns();
    runs.begin("a", "Add sign-in", "C:/app");
    const input = { questions: [{ question: "Which sign-in?", header: "Sign-in", options: [] }] };
    const payload = { sessionId: "a", requestId: "q", toolName: "AskUserQuestion", input };
    runs.handle({ type: "permission.requested", payload } as unknown as ChannelEvent);
    expect(sessionPhase(runs.get("a"))).toEqual({ kind: "question", detail: "Which sign-in?" });
    expect(askOf(runs.get("a")!, "")).toEqual({
      label: "Has a question",
      preview: "Which sign-in?",
      approvable: false,
    });
  });
});

describe("runningSubagents", () => {
  it("counts subagents still working in the latest turn", () => {
    const runs = createRuns();
    runs.begin("a", "Look around", "C:/app");
    expect(runningSubagents(runs.get("a"))).toBe(0);
    const turn = runs.get("a")!.turns[0];
    expect(
      runningSubagents({
        ...runs.get("a")!,
        turns: [
          {
            ...turn,
            items: [
              { kind: "tool", id: "1", name: "Task", summary: "", status: "running", input: {} },
              { kind: "tool", id: "2", name: "Agent", summary: "", status: "done", input: {} },
              { kind: "tool", id: "3", name: "Bash", summary: "", status: "running", input: {} },
            ],
          },
        ],
      }),
    ).toBe(1);
  });
});

describe("plan approval", () => {
  it("reads an ExitPlanMode request as a plan waiting for you", () => {
    const runs = createRuns();
    runs.begin("a", "Plan the tray icon", "C:/app");
    const input = { plan: "1. Draw the icons" };
    expect(
      sessionPhase({
        ...runs.get("a")!,
        permissions: [{ sessionId: "a", requestId: "r1", toolName: "ExitPlanMode", input }],
      }),
    ).toEqual({ kind: "plan", requestId: "r1", input, plan: "1. Draw the icons" });
  });
});
