import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newTurn, type Turn } from "./messages";
import type { HistoryMessage, PermissionRequest, SavedSubagent, SDKMessage } from "./protocol";
import {
  applyToTurns,
  askedBy,
  endedText,
  endSubagents,
  overviewLine,
  overviewOf,
  overviewText,
  reportOf,
  requestOf,
  savedTurns,
  sortTogether,
  startedTogether,
  statusOf,
  subagentLine,
  subagentsIn,
  workingIn,
} from "./subagents";

const cwd = "C:\\app";

const call = (id: string, name: string, input: object, parent: string | null = null) => ({
  type: "assistant",
  uuid: `${id}-call`,
  parent_tool_use_id: parent,
  message: { content: [{ type: "tool_use", id, name, input }] },
});
const said = (text: string, parent: string | null = null) => ({
  type: "assistant",
  uuid: `said-${text}`,
  parent_tool_use_id: parent,
  message: { content: [{ type: "text", text }] },
});
const result = (id: string, content: string, more: object = {}, parent: string | null = null) => ({
  type: "user",
  uuid: `${id}-result`,
  parent_tool_use_id: parent,
  message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content }] },
  ...more,
});
const task = (subtype: string, more: object) => ({ type: "system", subtype, ...more });
const ASYNC = "Async agent launched successfully.\nagentId: a1 (internal ID - do not mention to user.)";

const play = (turns: Turn[], ...messages: object[]) => {
  for (const message of messages) applyToTurns(turns, message as SDKMessage, cwd);
};
const line = (turns: Turn[], now = Date.now()) => subagentLine(subagentsIn(turns)[0], now, cwd);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
});
afterEach(() => void vi.useRealTimers());

describe("a subagent at work", () => {
  it("keeps its steps apart from the session's own", () => {
    const turns = [newTurn("Show a toast")];
    play(
      turns,
      call("t1", "Agent", { description: "Explore the tray", prompt: "Look at the tray" }),
      task("task_started", { task_id: "a1", tool_use_id: "t1", is_backgrounded: false }),
    );
    expect(line(turns, 1000)).toBe("Starting · 0:01");
    play(turns, call("r1", "Read", { file_path: "C:\\app\\src\\lib.rs" }, "t1"));

    expect(turns[0].items).toHaveLength(1);
    const [tool] = subagentsIn(turns);
    expect(tool.agent).toMatchObject({ taskId: "a1", work: { items: [{ id: "r1", name: "Read" }] } });
    expect(line(turns, 72_000)).toBe("Reading src\\lib.rs · 1:12");
  });

  it("says what it did and how long it took", () => {
    const turns = [newTurn("")];
    play(
      turns,
      call("t1", "Agent", { description: "Explore" }),
      call("r1", "Read", { file_path: "a.ts" }, "t1"),
      result("r1", "1\tx", {}, "t1"),
      call("r2", "Read", { file_path: "b.ts" }, "t1"),
      result("r2", "1\tx", {}, "t1"),
      said("The tray is in lib.rs", "t1"),
      result("t1", "The tray is in lib.rs", { tool_use_result: { status: "completed", totalDurationMs: 18_000 } }),
    );
    expect(line(turns)).toBe("Done · 2 files read · 18 s");
    expect(reportOf(subagentsIn(turns)[0])).toBe("The tray is in lib.rs");
  });

  it("goes on in the background after its step has returned, also in a later turn", () => {
    const turns = [newTurn("One")];
    play(turns, call("t1", "Agent", { description: "Check" }), result("t1", ASYNC));
    expect(statusOf(subagentsIn(turns)[0])).toBe("running");

    turns[0].status = "done";
    turns.push(newTurn("Two"));
    vi.setSystemTime(5000);
    play(turns, call("b1", "Bash", { command: "npm test", description: "Run the tests" }, "t1"));
    expect(line(turns)).toBe("Run the tests · 0:05");
    play(
      turns,
      task("task_notification", { task_id: "a1", status: "completed", summary: "", usage: { duration_ms: 110_000 } }),
    );
    expect(line(turns)).toBe("Done · 1 step · 1 m 50 s");
    expect(turns[1].items).toHaveLength(0);
  });

  it("tells one you stopped from one that failed", () => {
    const turns = [newTurn("")];
    play(
      turns,
      call("t1", "Agent", { description: "Check" }),
      result("t1", ASYNC, { tool_use_result: { agentId: "a1" } }),
    );
    const [tool] = subagentsIn(turns);
    tool.agent!.stopping = true;
    expect(line(turns)).toBe("Stopping…");
    vi.setSystemTime(41_000);
    play(turns, task("task_notification", { task_id: "a1", status: "stopped", summary: "" }));
    expect(line(turns)).toBe("Stopped by you after 41 s");

    play(turns, call("t2", "Agent", { description: "Check" }), {
      ...result("t2", ""),
      message: {
        role: "user",
        content: [{ type: "tool_result", tool_use_id: "t2", content: "Ran out of turns.", is_error: true }],
      },
    });
    expect(subagentLine(subagentsIn(turns)[1], 0, cwd)).toBe("Failed: Ran out of turns · the session carried on");
  });

  it("ends with the session", () => {
    const turns = [newTurn("")];
    play(turns, call("t1", "Agent", { description: "Check" }), result("t1", ASYNC));
    vi.setSystemTime(12_000);
    endSubagents(turns, "stopped");
    expect(workingIn(turns)).toHaveLength(0);
    expect(line(turns)).toBe("Stopped after 12 s");
  });
});

describe("a subagent that asks", () => {
  const request = {
    sessionId: "s",
    requestId: "b1",
    taskId: "a2",
    toolName: "Bash",
    input: { command: "cargo test notify" },
  } as PermissionRequest;

  it("is named with the ones it was started by", () => {
    const turns = [newTurn("")];
    play(
      turns,
      call("t1", "Agent", { description: "Review the export" }),
      task("task_started", { task_id: "a1", tool_use_id: "t1" }),
      call("t2", "Agent", { description: "Check page breaks" }, "t1"),
      task("task_started", { task_id: "a2", tool_use_id: "t2" }),
    );
    const [outer] = subagentsIn(turns);
    expect(askedBy(turns, request)).toEqual(["Review the export", "Check page breaks"]);
    expect(askedBy(turns, { ...request, taskId: undefined })).toEqual([]);
    expect(requestOf(outer, [request])).toBe(request);
    expect(subagentLine(outer, 0, cwd, request)).toBe("Wants to run cargo test notify");
    expect(subagentLine(outer, 125_000, cwd)).toBe("1 subagent of its own · 2:05");
  });
});

describe("many at once", () => {
  const start = (count: number) => {
    const turns = [newTurn("")];
    for (let i = 1; i <= count; i++) {
      play(
        turns,
        call(`t${i}`, "Agent", { description: `Helper ${i}` }),
        task("task_started", { task_id: `a${i}`, tool_use_id: `t${i}` }),
      );
    }
    return turns;
  };

  it("shares a heading from five on", () => {
    expect(startedTogether(start(4)[0].items).size).toBe(0);
    expect(startedTogether(start(5)[0].items).get("t1")).toHaveLength(5);
  });

  it("puts the one that needs you first and folds the rest", () => {
    const turns = start(8);
    play(
      turns,
      result("t1", "ok"),
      result("t2", "ok"),
      task("task_updated", { task_id: "a3", patch: { status: "killed" } }),
    );
    const asking = [{ taskId: "a8", toolName: "Bash", input: {} } as unknown as PermissionRequest];
    const sorted = sortTogether(subagentsIn(turns), asking);
    const ids = (tools: { id: string }[]) => tools.map(({ id }) => id);
    expect(ids(sorted.asking)).toEqual(["t8"]);
    expect(ids(sorted.working)).toEqual(["t4", "t5"]);
    expect(ids(sorted.more)).toEqual(["t6", "t7"]);
    expect(endedText(sorted.ended)).toBe("2 done · 1 stopped");
  });
});

describe("a session opened again", () => {
  const prompt = { type: "user", uuid: "p", parent_tool_use_id: null, message: { role: "user", content: "Go" } };
  const history = (...messages: object[]) => [prompt, ...messages] as unknown as HistoryMessage[];
  const saved = (toolId: string, messages: object[], more: Partial<SavedSubagent> = {}) =>
    ({ taskId: `task-${toolId}`, toolId, messages, finished: true, ...more }) as SavedSubagent;

  it("brings back what each did, helpers too", () => {
    const turns = savedTurns(
      {
        messages: history(call("t1", "Agent", { description: "Review" }), result("t1", "Fine")),
        subagents: [
          saved("t2", [call("r1", "Read", { file_path: "a.ts" }, "t2"), result("r1", "x", {}, "t2")], { ms: 22_000 }),
          saved("t1", [call("t2", "Agent", { description: "Totals" }, "t1"), result("t2", "ok", {}, "t1")], {
            ms: 125_000,
          }),
        ],
      },
      cwd,
      null,
    );
    const [outer, inner] = subagentsIn(turns);
    expect(subagentLine(outer, 0, cwd)).toBe("Done · 1 step · 2 m 5 s");
    expect(subagentLine(inner, 0, cwd)).toBe("Done · 1 file read · 22 s");
  });

  it("knows how one in the background ended", () => {
    const note = (status: string) =>
      `<task-notification>\n<task-id>a1</task-id>\n<tool-use-id>t1</tool-use-id>\n<status>${status}</status>\n<summary>Agent "Check" failed: Ran out of turns</summary>\n<usage><duration_ms>41000</duration_ms></usage>\n</task-notification>`;
    const open = (status: string) =>
      savedTurns(
        {
          messages: history(call("t1", "Agent", { description: "Check" }), result("t1", ASYNC), {
            type: "user",
            uuid: "n",
            parent_tool_use_id: null,
            message: { role: "user", content: note(status) },
          }),
          subagents: [saved("t1", [said("Looking", "t1")])],
        },
        cwd,
        null,
      );
    expect(line(open("failed"))).toBe("Failed: Ran out of turns · the session carried on");
    expect(line(open("stopped"))).toBe("Stopped after 41 s");
  });

  it("says when only the result was kept", () => {
    const turns = savedTurns(
      {
        messages: history(
          call("t1", "Agent", { description: "Check" }),
          result("t1", "All good.\nagentId: a1 (use SendMessage to continue)\n<usage>tokens: 5</usage>"),
        ),
      },
      cwd,
      null,
    );
    expect(line(turns)).toBe("Result saved, steps weren't");
    expect(reportOf(subagentsIn(turns)[0])).toBe("All good.");
  });
});

describe("the overview of a session's subagents", () => {
  const names = (rows: { tool: { summary: string }; depth: number }[]) =>
    rows.map(({ tool, depth }) => "-".repeat(depth) + tool.summary);

  it("puts who needs you first, then who works, then who is done, across turns", () => {
    const turns = [newTurn("One")];
    play(turns, call("t1", "Agent", { description: "Old" }), result("t1", "Found it"));
    turns.push(newTurn("Two"));
    play(
      turns,
      call("t2", "Agent", { description: "Works" }),
      call("t3", "Agent", { description: "Asks" }),
      task("task_started", { task_id: "a3", tool_use_id: "t3" }),
    );
    const requests = [{ requestId: "p1", toolName: "Bash", input: {}, taskId: "a3" }] as unknown as PermissionRequest[];
    const { asking, working, ended } = overviewOf(turns, requests);
    expect([asking, working, ended].map(names)).toEqual([["Asks"], ["Works"], ["Old"]]);
  });

  it("says how they ended once none is at work", () => {
    const turns = [newTurn("")];
    play(turns, call("t1", "Agent", { description: "Alone" }), result("t1", "Found it"));
    expect(overviewText(overviewOf(turns, []))).toEqual({ count: "1 subagent", rest: "" });
    play(
      turns,
      call("t2", "Agent", { description: "Fails" }),
      task("task_started", { task_id: "a2", tool_use_id: "t2" }),
      task("task_notification", { task_id: "a2", status: "failed", summary: "Ran out of turns" }),
    );
    expect(overviewText(overviewOf(turns, []))).toEqual({ count: "2 subagents", rest: " · 1 done · 1 failed" });
    expect(overviewLine(subagentsIn(turns)[1], 0, cwd)).toBe("Failed: Ran out of turns");
  });

  it("keeps helpers under the one that started them, and only marks the one that asks", () => {
    const turns = [newTurn("")];
    play(
      turns,
      call("t1", "Agent", { description: "Review" }),
      task("task_started", { task_id: "a1", tool_use_id: "t1" }),
      call("h1", "Agent", { description: "Check pages" }, "t1"),
      task("task_started", { task_id: "a2", tool_use_id: "h1" }),
    );
    const requests = [{ requestId: "p1", toolName: "Bash", input: {}, taskId: "a2" }] as unknown as PermissionRequest[];
    const { asking } = overviewOf(turns, requests);
    expect(names(asking)).toEqual(["Review", "-Check pages"]);
    expect(asking.map(({ request }) => !!request)).toEqual([false, true]);
    expect(overviewText(overviewOf(turns, requests))).toEqual({
      count: "2 subagents",
      rest: " · 1 working · 1 needs you",
    });
  });
});
