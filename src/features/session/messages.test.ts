import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyMessage, finishTurn, newTurn, turnsFromHistory, type Turn } from "./messages";
import type { SDKMessage, SessionMessage } from "./protocol";

const cwd = "C:\\work\\app";

// Test messages carry only the fields the reducers read.
const apply = (turn: Turn, message: object) => applyMessage(turn, message as SDKMessage, cwd);
const stream = (turn: Turn, event: object) => apply(turn, { type: "stream_event", event });
const assistant = (turn: Turn, ...content: object[]) => apply(turn, { type: "assistant", message: { content } });
const toolResult = (turn: Turn, block: object) =>
  apply(turn, { type: "user", message: { role: "user", content: [{ type: "tool_result", ...block }] } });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("streamed text", () => {
  it("collects deltas until the finished block arrives", () => {
    const turn = newTurn("hi");
    stream(turn, { type: "content_block_start", content_block: { type: "text", text: "" } });
    stream(turn, { type: "content_block_delta", delta: { type: "text_delta", text: "Hel" } });
    stream(turn, { type: "content_block_delta", delta: { type: "text_delta", text: "lo" } });
    expect(turn.streaming).toBe("Hello");

    assistant(turn, { type: "text", text: "Hello" });
    expect(turn.streaming).toBe("");
    expect(turn.items).toEqual([{ kind: "text", text: "Hello" }]);
  });
});

describe("thinking", () => {
  it("streams live and records how long it took", () => {
    const turn = newTurn("hi");
    stream(turn, { type: "content_block_start", content_block: { type: "thinking", thinking: "" } });
    stream(turn, { type: "content_block_delta", delta: { type: "thinking_delta", thinking: "Let me " } });
    stream(turn, { type: "content_block_delta", delta: { type: "thinking_delta", thinking: "look." } });
    expect(turn.items[0]).toMatchObject({ kind: "thinking", text: "Let me look.", live: true });

    vi.setSystemTime(3200);
    stream(turn, { type: "content_block_stop" });
    expect(turn.items[0]).toMatchObject({ live: false, seconds: 3 });
  });

  it("takes the final text from the assistant message", () => {
    const turn = newTurn("hi");
    stream(turn, { type: "content_block_start", content_block: { type: "thinking", thinking: "" } });
    assistant(turn, { type: "thinking", thinking: "Full summary" });
    expect(turn.items).toHaveLength(1);
    expect(turn.items[0]).toMatchObject({ text: "Full summary", live: false, seconds: 1 });
  });

  it("adds thinking that only arrives whole", () => {
    const turn = newTurn("hi");
    assistant(turn, { type: "thinking", thinking: "Quick thought" });
    expect(turn.items[0]).toMatchObject({ kind: "thinking", text: "Quick thought", live: false });
  });
});

describe("tool calls", () => {
  it("fills in the input once the full call arrives", () => {
    const turn = newTurn("hi");
    stream(turn, {
      type: "content_block_start",
      content_block: { type: "tool_use", id: "t1", name: "Read", input: {} },
    });
    expect(turn.items[0]).toMatchObject({ kind: "tool", id: "t1", status: "running", summary: "", input: undefined });

    assistant(turn, { type: "tool_use", id: "t1", name: "Read", input: { file_path: "C:\\work\\app\\a.ts" } });
    expect(turn.items).toHaveLength(1);
    expect(turn.items[0]).toMatchObject({ summary: "a.ts", input: { file_path: "C:\\work\\app\\a.ts" } });
  });

  it("records results and errors", () => {
    const turn = newTurn("hi");
    assistant(
      turn,
      { type: "tool_use", id: "t1", name: "Grep", input: { pattern: "x" } },
      { type: "tool_use", id: "t2", name: "Read", input: { file_path: "b.png" } },
    );
    toolResult(turn, { tool_use_id: "t1", content: "no match", is_error: true });
    toolResult(turn, { tool_use_id: "t2", content: [{ type: "text", text: "Image:" }, { type: "image" }] });
    expect(turn.items).toMatchObject([
      { status: "failed", output: "no match" },
      { status: "done", output: "Image:\n[image]" },
    ]);
  });

  it("ignores results for unknown calls", () => {
    const turn = newTurn("hi");
    toolResult(turn, { tool_use_id: "missing", content: "?" });
    expect(turn.items).toEqual([]);
  });
});

describe("results", () => {
  it("summarise a successful turn", () => {
    const turn = newTurn("hi");
    apply(turn, { type: "result", subtype: "success", num_turns: 2, duration_ms: 3400 });
    expect(turn.detail).toBe("2 turns · 3.4 s");
    apply(turn, { type: "result", subtype: "success", num_turns: 1, duration_ms: 500 });
    expect(turn.detail).toBe("1 turn · 0.5 s");
  });

  it("show the errors of a failed turn", () => {
    const turn = newTurn("hi");
    apply(turn, { type: "result", subtype: "error_max_turns", errors: ["Hit the limit", "Stopped"] });
    expect(turn.detail).toBe("Hit the limit; Stopped");
  });
});

describe("finishTurn", () => {
  const busyTurn = () => {
    const turn = newTurn("hi");
    stream(turn, { type: "content_block_start", content_block: { type: "thinking", thinking: "" } });
    assistant(turn, { type: "tool_use", id: "t1", name: "Grep", input: { pattern: "x" } });
    turn.streaming = "Partial";
    return turn;
  };

  it("keeps streamed text and closes open work", () => {
    const turn = busyTurn();
    finishTurn(turn, "done");
    expect(turn.status).toBe("done");
    expect(turn.streaming).toBe("");
    expect(turn.items).toMatchObject([{ kind: "thinking", live: false }, { status: "done" }, { text: "Partial" }]);
  });

  it("marks running tools as failed when the turn fails", () => {
    const turn = busyTurn();
    finishTurn(turn, "failed");
    expect(turn.items[1]).toMatchObject({ status: "failed" });
    expect(turn.detail).toBe("Failed");
  });

  it("keeps an existing detail unless a new one is given", () => {
    const turn = newTurn("hi");
    turn.detail = "Hit the limit";
    finishTurn(turn, "failed");
    expect(turn.detail).toBe("Hit the limit");

    const other = newTurn("hi");
    finishTurn(other, "stopped", "Stopped");
    expect(other.detail).toBe("Stopped");
  });

  it("does nothing once the turn has finished", () => {
    const turn = newTurn("hi");
    finishTurn(turn, "done", "First");
    finishTurn(turn, "failed", "Second");
    expect(turn).toMatchObject({ status: "done", detail: "First" });
  });
});

describe("turnsFromHistory", () => {
  const entry = (type: string, message: object, extra: object = {}) =>
    ({
      type,
      uuid: "u",
      session_id: "s1",
      message,
      parent_tool_use_id: null,
      parent_agent_id: null,
      ...extra,
    }) as SessionMessage;
  const prompt = (text: string, extra?: object) =>
    entry("user", { role: "user", content: [{ type: "text", text }] }, extra);
  const reply = (...content: object[]) => entry("assistant", { role: "assistant", content });
  const result = (id: string, content: string) =>
    entry("user", { role: "user", content: [{ type: "tool_result", tool_use_id: id, content }] });

  it("records each turn's last entry and stops at a rewind point", () => {
    const at = (uuid: string, item: SessionMessage) => ({ ...item, uuid });
    const history = [
      at("p1", prompt("Fix the bug")),
      at("a1", reply({ type: "text", text: "Fixed it." })),
      at("p2", prompt("Now add a test")),
      at("a2", reply({ type: "text", text: "Added." })),
    ];
    expect(turnsFromHistory(history, cwd, "stopped").map((turn) => turn.lastUuid)).toEqual(["a1", "a2"]);
    const cut = turnsFromHistory(history, cwd, "stopped", "a1");
    expect(cut.map((turn) => [turn.prompt, turn.status])).toEqual([["Fix the bug", "done"]]);
  });

  it("starts a turn at each prompt and fills it with the replies", () => {
    const turns = turnsFromHistory(
      [
        prompt("Fix the bug"),
        reply({ type: "tool_use", id: "t1", name: "Read", input: { file_path: "C:\work\app\a.ts" } }),
        result("t1", "file body"),
        reply({ type: "text", text: "Fixed it." }),
        entry("user", { role: "user", content: "Now add a test" }, { origin: { kind: "human" } }),
        reply({ type: "text", text: "Added." }),
      ],
      cwd,
      "completed",
    );
    expect(turns.map((turn) => [turn.prompt, turn.status])).toEqual([
      ["Fix the bug", "done"],
      ["Now add a test", "done"],
    ]);
    expect(turns[0].items).toMatchObject([
      { kind: "tool", id: "t1", name: "Read", status: "done", output: "file body" },
      { kind: "text", text: "Fixed it." },
    ]);
    expect(turns[1].items).toEqual([{ kind: "text", text: "Added." }]);
  });

  it("skips messages Claude Code wrote itself and subagent messages", () => {
    const turns = turnsFromHistory(
      [
        prompt("Fix the bug"),
        prompt("[Request interrupted by user]"),
        prompt("<local-command-stdout>Compacted</local-command-stdout>"),
        prompt("<task-notification>done</task-notification>", { origin: { kind: "task-notification" } }),
        entry(
          "assistant",
          { role: "assistant", content: [{ type: "text", text: "inside" }] },
          { parent_tool_use_id: "t9" },
        ),
        reply({ type: "thinking", thinking: "" }, { type: "text", text: "Done." }),
      ],
      cwd,
      null,
    );
    expect(turns).toHaveLength(1);
    expect(turns[0].items).toEqual([{ kind: "text", text: "Done." }]);
  });

  it("shows how the last run ended", () => {
    const history = [prompt("One"), reply({ type: "text", text: "a" }), prompt("Two")];
    expect(turnsFromHistory(history, cwd, "stopped").map((turn) => [turn.status, turn.detail])).toEqual([
      ["done", ""],
      ["stopped", "Stopped"],
    ]);
    expect(turnsFromHistory(history, cwd, "failed").at(-1)?.status).toBe("failed");
  });

  it("has no turns for a missing transcript", () => {
    expect(turnsFromHistory([], cwd, "completed")).toEqual([]);
  });
});

describe("a session that was shortened or resumed", () => {
  const entry = (type: string, uuid: string, more: object) =>
    ({ type, uuid, parent_tool_use_id: null, ...more }) as unknown as SessionMessage;
  const said = (uuid: string, content: string) => entry("user", uuid, { message: { content } });
  const answered = (uuid: string, text: string, model = "opus") =>
    entry("assistant", uuid, { message: { model, content: [{ type: "text", text }] } });

  it("marks where the conversation was shortened", () => {
    const compact_metadata = { pre_tokens: 168000, post_tokens: 32000, duration_ms: 41000 };
    const history = [
      said("u1", "Build it"),
      answered("a1", "Half done"),
      entry("system", "b1", { subtype: "compact_boundary", compact_metadata }),
      answered("a2", "Done"),
    ];
    const [turn] = turnsFromHistory(history, "", null);
    expect(turn.items.map((item) => item.kind)).toEqual(["text", "compacted", "text"]);
    expect(turn.items[1]).toEqual({ kind: "compacted", before: 168000, after: 32000, ms: 41000 });
  });

  it("joins a turn that was taken up again after an error", () => {
    const history = [
      said("u1", "Build it"),
      answered("a1", "Half done"),
      answered("e1", "API Error: Overloaded", "<synthetic>"),
      said("u2", "Continue from where you left off."),
      answered("a2", "Done"),
    ];
    const turns = turnsFromHistory(history, "", null);
    expect(turns).toHaveLength(1);
    expect(turns[0].items).toEqual([
      { kind: "text", text: "Half done" },
      { kind: "text", text: "Done" },
    ]);
  });
});
