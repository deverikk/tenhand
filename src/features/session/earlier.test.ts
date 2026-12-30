import { beforeEach, describe, expect, it, vi } from "vitest";
import { HistoryParts } from "../../../sidecar/src/parts";
import { commands, events } from "../../core";
import { editedFiles, madeHere } from "./details";
import { loadBackTo, loadEarlier, loadWhole } from "./earlier";
import type { ChannelEvent, LoadHistory, OpenedSession } from "./feature";
import { filesChanged, tasksLeft } from "./handoffText";
import type { Turn } from "./messages";
import { chaptersOf } from "./outline";
import type { HistoryMessage, SavedSubagent } from "./protocol";
import { sentMessages } from "./recall";
import { runs } from "./runs";
import { overviewOf, savedTurns, statusOf } from "./subagents";
import { shortenedIn, toolNames } from "./context";
import { touchedPaths } from "./touched";
import { loadTranscript } from "./transcript";

vi.hoisted(() => vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), Channel: class {} }));

vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 5, 1) });

const cwd = "C:\\app";
const session = { cwd, folder: cwd, outcome: "stopped", resumeAt: null } as OpenedSession;

let count = 0;
const entry = (type: string, content: unknown, more = {}) => ({
  type,
  uuid: `u${++count}`,
  timestamp: new Date(Date.UTC(2026, 0, 1, 10, count)).toISOString(),
  parent_tool_use_id: null,
  message: { role: type, content },
  ...more,
});
const step = (id: string, name: string, input: object, output: string | null = "ok", failed = false) => [
  entry("assistant", [{ type: "tool_use", id, name, input }]),
  ...(output === null
    ? []
    : [entry("user", [{ type: "tool_result", tool_use_id: id, content: output, is_error: failed }])]),
];
const said = (text: string) => entry("assistant", [{ type: "text", text }]);
const note = (id: string, status: string) =>
  entry(
    "user",
    `<task-notification>\n<tool-use-id>${id}</tool-use-id>\n<status>${status}</status>\n<summary>Agent "Later" failed: Too long</summary>\n<result>${"r".repeat(500)}</result>\n</task-notification>`,
  );

const history = [
  said("A reply whose message is gone"),
  entry("user", "One"),
  ...step("r1", "Read", { file_path: "src\\a.ts" }, "x".repeat(400)),
  ...step("w1", "Write", { file_path: "C:\\app\\notes.md", content: "n" }, "File created successfully at: notes.md"),
  ...step("a1", "Agent", { description: "Now", prompt: "p".repeat(500) }, "Found it"),
  ...step("a2", "Agent", { description: "Later" }, "Async agent launched successfully.\nagentId: later1"),
  said("Done with one"),
  entry("user", "Two", { attachments: [{ kind: "file", name: "a.ts", path: "C:\\app\\a.ts" }] }),
  ...step("k1", "TaskCreate", { subject: "Build" }, "Task #1 created"),
  ...step("k2", "TaskCreate", { subject: "Test" }, "Task #2 created"),
  ...step("k3", "TaskUpdate", { taskId: "1", status: "completed" }),
  entry("user", "And the date", { midTurn: true }),
  ...step("e1", "Edit", { file_path: "src\\a.ts", old_string: "a", new_string: "b" }),
  ...step("e2", "Edit", { file_path: "src\\b.ts", old_string: "a", new_string: "b" }, "No such text", true),
  entry("user", "[Request interrupted by user]"),
  entry("user", "Continue from where you left off."),
  said("Going on"),
  entry("user", "Three"),
  {
    ...entry("system", null),
    subtype: "compact_boundary",
    message: null,
    compact_metadata: { pre_tokens: 9000, post_tokens: 100 },
    summary: "What happened",
  },
  note("a2", "failed"),
  ...step("m1", "mcp__github__get", { q: "x" }),
  said("Done with three"),
  entry("user", "Four"),
  ...step("k4", "TaskUpdate", { taskId: "2", status: "in_progress" }),
  ...step("e3", "Edit", { file_path: "src\\c.ts", old_string: "a", new_string: "b" }),
  ...step("x1", "Bash", { command: "npm test" }, null),
] as unknown as HistoryMessage[];
const subagents = [
  {
    taskId: "now1",
    toolId: "a1",
    messages: step("s1", "Read", { file_path: "z.ts" }),
    finished: true,
    ms: 5000,
  },
  { taskId: "later1", toolId: "a2", messages: [said("Looking")], finished: true },
] as unknown as SavedSubagent[];

/** Turns get a new id each time a session is read. */
const plain = (turns: readonly Turn[]) =>
  JSON.parse(JSON.stringify(turns, (key, value) => (key === "id" && /^[\da-f]{8}-/.test(value) ? undefined : value)));

let fails = false;
const asked: LoadHistory[] = [];
let limit = 1;
const histories = new HistoryParts(async () => history);
const answer = (event: object) => {
  const sent = JSON.parse(JSON.stringify(event)) as ChannelEvent;
  runs.handle(sent);
  events.emit("sidecar.event", sent);
};
commands.register({
  id: "session.loadHistory",
  title: "",
  run: (args) => {
    const command = { type: "session.history", ...(args as LoadHistory) } as const;
    asked.push(args as LoadHistory);
    if (fails) return answer({ type: "error", payload: { message: "Disk trouble", command } });
    void histories.answer({ ...command, limit }).then((part) => {
      const here = JSON.stringify(part.messages);
      const own = subagents.filter(({ toolId }) => here.includes(`"id":"${toolId}"`));
      const { sessionId, before } = command;
      answer({ type: "session.history", payload: { sessionId, before, ...part, subagents: own } });
    });
  },
});

let id = "";
const run = () => runs.get(id)!;

describe("a long chat", () => {
  const whole = savedTurns({ messages: history, subagents }, cwd, "stopped");

  beforeEach(() => {
    id = crypto.randomUUID();
    asked.length = 0;
    fails = false;
    limit = 1;
  });

  it("is the same once all its parts are there", async () => {
    for (limit of [1, 6, 14, 25]) {
      id = crypto.randomUUID();
      await loadTranscript(id, session);
      expect(run().earlier).not.toBeNull();
      expect(run().turns).toHaveLength(whole.length);
      const ids = run().turns.map((turn) => turn.id);
      await loadWhole(id);
      expect(run().earlier).toBeNull();
      expect(plain(run().turns)).toEqual(plain(whole));
      expect(run().turns.map((turn) => turn.id)).toEqual(ids);
    }
  });

  it("knows as much about the session before that", async () => {
    await loadTranscript(id, session);
    const { turns, earlier } = run();
    expect(earlier).toMatchObject({ turns: 4, state: "idle" });
    expect(turns[1].items.some(({ kind }) => kind === "text")).toBe(false);
    const said = (all: readonly Turn[]) =>
      all.map(({ prompt, attachments, sentAt, repliedAt, lastUuid, status }) => ({
        ...{ prompt, attachments, sentAt, repliedAt, lastUuid, status },
      }));
    expect(said(turns)).toEqual(said(whole));
    const facts = (all: Turn[]) => ({
      sent: sentMessages(all),
      touched: touchedPaths(all, cwd),
      changed: filesChanged(all, cwd),
      made: madeHere(all, cwd),
      edited: editedFiles(all, cwd, []),
      tools: [...toolNames(all)].sort(),
      shortened: shortenedIn(all)?.times,
      tasks: tasksLeft(all).map(({ text, status }) => [text, status]),
      chapters: chaptersOf(all, 0).map(({ said, outcome, day }) => [said, outcome, day]),
      subagents: overviewOf(all, []).ended.map(({ tool }) => [tool.summary, statusOf(tool), tool.agent?.error]),
    });
    expect(facts(turns)).toEqual(facts(whole));
    expect(facts(whole).subagents).toEqual([
      ["Now", "done", undefined],
      ["Later", "failed", 'Agent "Later" failed: Too long'],
    ]);
  });

  it("loads back only as far as it has to, and each part once", async () => {
    await loadTranscript(id, session);
    await Promise.all([loadBackTo(id, 2), loadEarlier(id)]);
    expect(run().earlier?.turns).toBe(2);
    await loadBackTo(id, 3);
    await loadBackTo(id, -1);
    expect(asked).toHaveLength(3);
  });

  it("keeps the answer Claude is working on while it loads", async () => {
    await loadTranscript(id, session);
    runs.begin(id, "Five", null);
    await loadWhole(id);
    expect(run().turns.map(({ prompt }) => prompt)).toEqual(["", "One", "Two", "Three", "Four", "Five"]);
    expect(runs.running(id)).toBe(true);
  });

  it("can be asked for again when a part doesn't come", async () => {
    await loadTranscript(id, session);
    fails = true;
    await expect(loadEarlier(id)).rejects.toThrow("Disk trouble");
    expect(run().earlier).toMatchObject({ turns: 4, state: "failed" });
    fails = false;
    await loadEarlier(id);
    expect(run().earlier).toMatchObject({ turns: 3, state: "idle" });
  });

  it("comes in one piece when it is short", async () => {
    limit = 300;
    await loadTranscript(id, session);
    expect(run().earlier).toBeNull();
    expect(plain(run().turns)).toEqual(plain(whole));
  });
});
