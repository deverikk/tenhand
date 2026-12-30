import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { eventLines, sessionHistory } from "./history.ts";
import { outlineOf } from "./outline.ts";
import { HistoryParts, partStart } from "./parts.ts";
import type { HistoryMessage, HistoryPart } from "./protocol.ts";
import { savedSubagents } from "./subagents.ts";
import { promptOf, turnStarts } from "./turns.ts";

const ID = "5f0c2b1e-8a57-4f9e-9d53-0c7c1c0a7d11";
const CWD = "C:\\work";

/** Writes entries the way Claude Code does, each after the one before unless it says otherwise. */
function transcript() {
  const lines: string[] = [];
  let count = 0;
  let last: string | null = null;
  const id = () => `00000000-0000-4000-8000-${String(++count).padStart(12, "0")}`;
  const add = (entry: Record<string, unknown>, follow = true) => {
    const uuid = id();
    const timestamp = new Date(Date.UTC(2026, 0, 1, 10, 0, count)).toISOString();
    const about = { isSidechain: false, userType: "external", cwd: CWD, sessionId: ID, version: "2.1.0" };
    lines.push(JSON.stringify({ parentUuid: last, ...about, ...entry, uuid, timestamp }));
    if (follow) last = uuid;
    return uuid;
  };
  const user = (content: unknown, more = {}) => add({ type: "user", message: { role: "user", content }, ...more });
  const reply = (content: unknown[], more = {}) =>
    add({ type: "assistant", message: { id: `m${count}`, role: "assistant", model: "opus", content }, ...more });
  const said = (text: string) => reply([{ type: "text", text }]);
  const step = (name: string, input: object, output = "ok") => {
    const tool = `t${count}`;
    reply([{ type: "tool_use", id: tool, name, input }]);
    user([{ type: "tool_result", tool_use_id: tool, content: output }]);
    return tool;
  };
  const compact = () => {
    const logicalParentUuid = last;
    const compactMetadata = { trigger: "auto", preTokens: 1000, postTokens: 100 };
    add({ type: "system", subtype: "compact_boundary", parentUuid: null, logicalParentUuid, compactMetadata });
    user("This session is being continued", { isCompactSummary: true });
  };
  return { add, user, reply, said, step, compact, at: () => last, goTo: (uuid: string | null) => (last = uuid), lines };
}

function longSession() {
  const t = transcript();
  let agent = "";
  for (let turn = 1; turn <= 30; turn++) {
    t.user(`Message ${turn}`);
    t.step("Read", { file_path: `C:\\work\\${turn}.ts` }, "1\tx".repeat(50));
    if (turn === 5) agent = t.step("Agent", { description: "Look around", prompt: "Look" }, "Found it");
    if (turn === 7 || turn === 27) {
      const source_uuid = `00000000-0000-4000-9000-0000000000${10 + turn}`;
      t.add({
        type: "attachment",
        attachment: { type: "queued_command", prompt: "And the date", source_uuid, commandMode: "prompt" },
      });
      t.said("With the date");
    }
    if (turn === 9) {
      const attachment = { type: "hook_success", hookName: "Stop", hookEvent: "Stop", stdout: "checked", stderr: "" };
      t.add({ type: "attachment", attachment });
    }
    const fork = t.at();
    t.said(`Reply ${turn}`);
    if (turn === 13 || turn === 24) {
      t.user("This was rewound");
      t.said("And so was this");
      t.goTo(fork);
      t.said(`Reply ${turn} again`);
    }
    if (turn === 10 || turn === 20) t.compact();
  }
  return { lines: t.lines, agent };
}

async function inParts(read: (cursor?: string) => Promise<HistoryPart>) {
  const parts = [await read()];
  while (parts[0].earlier) parts.unshift(await read(parts[0].earlier.cursor));
  return parts;
}

describe("a history in parts", () => {
  let config: string;
  let agent: string;
  const previous = process.env.CLAUDE_CONFIG_DIR;

  before(async () => {
    config = await mkdtemp(join(tmpdir(), "tenhand-parts-"));
    process.env.CLAUDE_CONFIG_DIR = config;
    const project = join(config, "projects", "C--work");
    const helpers = join(project, ID, "subagents");
    await mkdir(helpers, { recursive: true });
    const session = longSession();
    agent = session.agent;
    await writeFile(join(project, `${ID}.jsonl`), `${session.lines.join("\n")}\n`);
    const side = transcript();
    side.user("Look", { isSidechain: true, agentId: "a1" });
    side.reply([{ type: "text", text: "Found it" }], { isSidechain: true, agentId: "a1" });
    await writeFile(join(helpers, "agent-a1.jsonl"), `${side.lines.join("\n")}\n`);
    await writeFile(join(helpers, "agent-a1.meta.json"), JSON.stringify({ toolUseId: agent }));
  });

  after(async () => {
    if (previous === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = previous;
    await rm(config, { recursive: true, force: true });
  });

  it("is the whole again when its parts are put together, across what was compacted, rewound and queued", async () => {
    const whole = await sessionHistory(ID, CWD);
    const prompts = whole.map(promptOf).filter((prompt) => prompt !== null);
    assert.equal(turnStarts(whole).length, 30);
    assert.equal(prompts.filter((prompt) => prompt === "And the date").length, 2);
    assert.ok(!prompts.includes("This was rewound"));
    assert.equal(whole.filter(({ type }) => type === "system").length, 3);

    for (const limit of [1, 4, 7, 25, 60]) {
      const histories = new HistoryParts(sessionHistory);
      const parts = await inParts((before) => histories.answer({ sessionId: ID, cwd: CWD, limit, before }));
      assert.deepEqual(
        parts.flatMap(({ messages }) => messages),
        whole,
      );
      assert.ok(parts.length > 1 && parts.every(({ messages }) => promptOf(messages[0]) !== null));
      assert.equal(parts.filter(({ earlier }) => earlier?.outline).length, 1);
    }
  });

  it("reads the session again when what came before isn't held anymore", async () => {
    const whole = await sessionHistory(ID, CWD);
    const parts = await inParts((before) =>
      new HistoryParts(sessionHistory).answer({ sessionId: ID, cwd: CWD, limit: 20, before }),
    );
    assert.deepEqual(
      parts.flatMap(({ messages }) => messages),
      whole,
    );
    const lost = new HistoryParts(sessionHistory).answer({ sessionId: ID, cwd: CWD, limit: 20, before: "gone" });
    await assert.rejects(lost, /has changed/);
  });

  it("comes in one piece when it is short, or when nobody asked for parts", async () => {
    const whole = await sessionHistory(ID, CWD);
    assert.deepEqual(await new HistoryParts(sessionHistory).answer({ sessionId: ID, cwd: CWD, limit: 1000 }), {
      messages: whole,
    });
    assert.deepEqual(await new HistoryParts(sessionHistory).answer({ sessionId: ID, cwd: CWD }), { messages: whole });
  });

  it("ends where a rewound conversation goes on", async () => {
    const whole = await sessionHistory(ID, CWD);
    const until = whole[turnStarts(whole)[12] - 1].uuid;
    const part = await new HistoryParts(sessionHistory).answer({ sessionId: ID, cwd: CWD, limit: 8, until });
    assert.equal(part.messages.at(-1)!.uuid, until);
    assert.ok(part.messages.length <= 8);
  });

  it("brings the subagents of a part along, and only those", async () => {
    const histories = new HistoryParts(sessionHistory);
    const parts = await inParts((before) => histories.answer({ sessionId: ID, cwd: CWD, limit: 20, before }));
    const found = await Promise.all(parts.map(({ messages }) => savedSubagents(ID, messages)));
    assert.deepEqual(
      found.flat().map(({ taskId, toolId, messages }) => [taskId, toolId, messages.length]),
      [["a1", agent, 2]],
    );
  });
});

const message = (type: "user" | "assistant", content: unknown, uuid = "x") =>
  ({ type, uuid, parent_tool_use_id: null, message: { role: type, content } }) as unknown as HistoryMessage;

describe("where a part starts", () => {
  const turn = (size: number) => [
    message("user", "Go"),
    message("assistant", [{ type: "text", text: "x".repeat(size) }]),
  ];

  it("keeps to the size and never cuts a turn", () => {
    const messages = [...turn(1000), ...turn(1000), ...turn(1000)];
    assert.equal(partStart(messages, 100), 0);
    assert.equal(partStart(messages, 100, 2500), 2);
    assert.equal(partStart(messages, 3), 4);
    assert.equal(partStart(messages, 1), 4);
    assert.equal(partStart(messages, 100, 10), 4);
    assert.equal(partStart(turn(1000), 1, 10), 0);
  });
});

describe("the outline of a history", () => {
  it("keeps what says something about the session, and little else", () => {
    const long = "x".repeat(5000);
    const use = (id: string, name: string, input: object) =>
      message("assistant", [{ type: "tool_use", id, name, input }]);
    const result = (id: string, content: string, is_error = false) =>
      message("user", [{ type: "tool_result", tool_use_id: id, content, is_error }]);
    const messages = [
      message("user", "Build it"),
      message("assistant", [{ type: "thinking", thinking: long }]),
      use("r1", "Read", { file_path: "a.ts" }),
      result("r1", long),
      use("r2", "Read", { file_path: "a.ts" }),
      result("r2", long),
      use("e1", "Edit", { file_path: "a.ts", old_string: long, new_string: long }),
      result("e1", "failed", true),
      message("assistant", [{ type: "text", text: long }], "end"),
    ];
    const outline = outlineOf(messages);
    assert.ok(JSON.stringify(outline).length < 1500);
    assert.equal(outline.at(-1)!.uuid, "end");
    const steps = outline.flatMap(({ message: { content } }: any) => content).filter((block) => block.type);
    assert.deepEqual(steps, [
      { type: "tool_use", id: "r1", name: "Read", input: { file_path: "a.ts" } },
      { type: "tool_use", id: "e1", name: "Edit", input: { file_path: "a.ts" } },
      { type: "tool_result", tool_use_id: "e1", is_error: true, content: "failed" },
    ]);
  });
});

it("finds the lines with attachments and notices, also across reads", async () => {
  const attached = (id: number) => JSON.stringify({ type: "attachment", uuid: `é${id}` });
  const notice = JSON.stringify({ type: "system", subtype: "informational", content: '"type":"attachment"' });
  const text = [
    attached(1),
    '{"type":"user"}',
    attached(2),
    attached(3),
    notice,
    '{"type":"user"}',
    attached(4),
    notice,
  ].join("\n");
  const bytes = Buffer.from(text);
  for (const size of [1, 7, 40, bytes.length]) {
    const chunks = async function* () {
      for (let at = 0; at < bytes.length; at += size) yield bytes.subarray(at, at + size);
    };
    const found: string[] = [];
    for await (const line of eventLines(chunks())) found.push(line);
    assert.deepEqual(found, [...[1, 2, 3].map(attached), notice, attached(4), notice]);
  }
});
