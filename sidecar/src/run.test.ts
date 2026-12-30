import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import type { MessagesRead } from "./protocol.ts";
import { Inbox, Run, type RunningQuery } from "./run.ts";

const message = (fields: object) => fields as SDKMessage;
const state = (state: string) => message({ type: "system", subtype: "session_state_changed", state });
const tasks = (...ids: string[]) =>
  message({ type: "system", subtype: "background_tasks_changed", tasks: ids.map((task_id) => ({ task_id })) });
const init = message({ type: "system", subtype: "init" });
const working = message({ type: "stream_event" });
const done = message({ type: "result", subtype: "success", is_error: false, result: "Done." });
const refused = message({ type: "result", subtype: "success", is_error: true, result: "No such model" });
const broken = message({ type: "result", subtype: "error_during_execution", is_error: true, errors: ["a", "b"] });

const lifecycle = (command_uuid: string, state: string) => message({ type: "command_lifecycle", command_uuid, state });

const settled = () => new Promise<void>((resolve) => setImmediate(resolve));

/** Stands in for a Claude Code process: it says what the test tells it to, and exits once its input closes. */
class FakeQuery implements RunningQuery {
  interrupts = 0;
  /** What reached Claude Code and still waits there. */
  waiting: { uuid: string; text: string }[] = [];
  /** Everything asked of Claude Code besides messages, in order. */
  asked: string[] = [];
  failOnExit?: Error;
  interruptFails = false;
  #said: SDKMessage[] = [];
  #exited = false;
  #wake = () => {};

  constructor(inbox: Inbox) {
    void (async () => {
      for await (const sent of inbox) if (sent.uuid) this.#arrive(sent as { uuid: string });
      this.exit();
    })();
  }

  async say(...messages: SDKMessage[]) {
    this.#said.push(...messages);
    this.#wake();
    await settled();
  }

  exit() {
    this.#exited = true;
    this.#wake();
  }

  #arrive(sent: { uuid: string }) {
    const { message } = sent as unknown as { message: { content: { text: string }[] } };
    this.waiting.push({ uuid: sent.uuid, text: message.content[0].text });
    void this.say(lifecycle(sent.uuid, "queued"));
  }

  /** Claude reads everything that waits. */
  async read() {
    const read = this.waiting.splice(0);
    await this.say(...read.map(({ uuid }) => lifecycle(uuid, "started")));
  }

  async cancelAsyncMessage(uuid: string) {
    const index = this.waiting.findIndex((message) => message.uuid === uuid);
    this.asked.push(index < 0 ? "too late" : `cancel ${this.waiting[index].text}`);
    if (index >= 0) this.waiting.splice(index, 1);
    return index >= 0;
  }

  async interrupt() {
    this.asked.push("interrupt");
    this.interrupts++;
    if (this.interruptFails) throw new Error("no answer");
  }

  async *[Symbol.asyncIterator]() {
    while (true) {
      const next = this.#said.shift();
      if (next) yield next;
      else if (this.#exited) break;
      else await new Promise<void>((resolve) => (this.#wake = resolve));
    }
    if (this.failOnExit) throw this.failOnExit;
  }
}

function start() {
  const abort = new AbortController();
  const reads: Omit<MessagesRead, "sessionId">[] = [];
  const run = new Run(abort, (read) => reads.push(read));
  run.inbox.send("hi");
  const claude = new FakeQuery(run.inbox);
  const seen: SDKMessage[] = [];
  const ending = run.follow(claude, (message) => seen.push(message));
  return { abort, run, claude, seen, reads, ending };
}

beforeEach(() => mock.timers.enable({ apis: ["setTimeout"] }));
afterEach(() => mock.timers.reset());

test("hands messages over in order, also ones sent while it waits", async () => {
  const inbox = new Inbox();
  const read: unknown[] = [];
  const reading = (async () => {
    for await (const { message } of inbox) read.push(message.content);
  })();
  inbox.send("one");
  inbox.send("two");
  await settled();
  inbox.send("three");
  inbox.close();
  await reading;
  assert.deepEqual(
    read,
    ["one", "two", "three"].map((text) => [{ type: "text", text }]),
  );
  assert.throws(() => inbox.send("four"), /doesn't take messages/);
});

test("ends once Claude is idle, and passes every message on", async () => {
  const { run, claude, seen, ending } = start();
  await claude.say(state("running"), init, done);
  assert.equal(run.inbox.closed, false);
  await claude.say(state("idle"));
  assert.deepEqual(await ending, { reason: "completed" });
  assert.deepEqual(seen, [state("running"), init, done, state("idle")]);
});

test("stays open for an answer it is waiting on", async () => {
  const { run, claude, ending } = start();
  let answer = () => {};
  run.hold(new Promise<void>((resolve) => (answer = resolve)));
  await claude.say(state("running"), done, state("idle"));
  assert.equal(run.inbox.closed, false);
  answer();
  await settled();
  assert.equal(run.inbox.closed, true);
  assert.deepEqual(await ending, { reason: "completed" });
});

test("stops waiting for an answer that takes longer than it may", async () => {
  const { run, claude, ending } = start();
  run.hold(new Promise(() => {}), 20);
  await claude.say(state("running"), done, state("idle"));
  assert.equal(run.inbox.closed, false);
  assert.deepEqual(await ending, { reason: "completed" });
});

test("ends at the result when Claude Code doesn't report its state", async () => {
  const { claude, ending } = start();
  await claude.say(init, done);
  assert.deepEqual(await ending, { reason: "completed" });
});

test("ignores being idle before the message was answered", async () => {
  const { run, claude } = start();
  await claude.say(state("idle"));
  assert.equal(run.inbox.closed, false);
});

test("stays open for background tasks and the turn their news starts", async () => {
  const { run, claude, ending } = start();
  await claude.say(state("running"), tasks("a"), done, state("idle"));
  assert.equal(run.inbox.closed, false);
  await claude.say(tasks(), state("running"));
  mock.timers.tick(60_000);
  assert.equal(run.inbox.closed, false);
  await claude.say(done, state("idle"));
  assert.deepEqual(await ending, { reason: "completed" });
});

test("ends when the last background task brings no news", async () => {
  const { run, claude, ending } = start();
  await claude.say(tasks("a"), state("running"), done, state("idle"), tasks());
  assert.equal(run.inbox.closed, false);
  mock.timers.tick(2_000);
  assert.deepEqual(await ending, { reason: "completed" });
  assert.equal(claude.interrupts, 0);
});

test("ends background tasks that never finish", async () => {
  const { run, claude, ending } = start();
  await claude.say(state("running"), tasks("server"), done, state("idle"));
  mock.timers.tick(10 * 60_000 - 1);
  assert.equal(run.inbox.closed, false);
  mock.timers.tick(1);
  assert.deepEqual(await ending, { reason: "completed" });
  assert.equal(claude.interrupts, 1);
});

test("keeps background tasks until the session wakes", async () => {
  const { run, claude, ending } = start();
  const answer = { scheduledFor: Date.now() + 60 * 60_000, clampedDelaySeconds: 3600 };
  const scheduled = message({ type: "user", parent_tool_use_id: null, tool_use_result: answer });
  await claude.say(state("running"), tasks("build"), scheduled, done, state("idle"));
  mock.timers.tick(59 * 60_000);
  assert.equal(run.inbox.closed, false);
  mock.timers.tick(2 * 60_000);
  assert.deepEqual(await ending, { reason: "completed" });
});

test("reports an error result as a failure, also when the process then exits badly", async () => {
  for (const [result, text] of [
    [refused, "No such model"],
    [broken, "a; b"],
  ] as const) {
    const { claude, ending } = start();
    claude.failOnExit = new Error("exited with code 1");
    await claude.say(state("running"), result, state("idle"));
    assert.deepEqual(await ending, { reason: "failed", error: `Claude Code returned an error result: ${text}` });
  }
});

test("reports a crash as a failure", async () => {
  const { run, claude, ending } = start();
  claude.failOnExit = new Error("exited with code 3");
  claude.exit();
  assert.deepEqual(await ending, { reason: "failed", error: "exited with code 3" });
  assert.equal(run.inbox.closed, true);
});

test("stops a turn, whatever its result says", async () => {
  const { run, claude, ending } = start();
  claude.failOnExit = new Error("exited with code 1");
  await claude.say(state("running"), init);
  run.stop();
  await claude.say(broken, state("idle"));
  assert.deepEqual(await ending, { reason: "stopped" });
  assert.equal(claude.interrupts, 1);
});

test("stops again when the first try came before Claude Code read the message", async () => {
  const { run, claude, ending } = start();
  run.stop();
  await claude.say(state("running"), init);
  assert.equal(claude.interrupts, 2);
  await claude.say(broken, state("idle"));
  assert.deepEqual(await ending, { reason: "stopped" });
});

test("stops while only background tasks are left", async () => {
  const { run, claude, ending } = start();
  await claude.say(state("running"), tasks("server"), done, state("idle"));
  run.stop();
  assert.deepEqual(await ending, { reason: "stopped" });
});

test("aborts when it can't be interrupted, or hasn't started", async () => {
  const { abort, run, claude } = start();
  claude.interruptFails = true;
  run.stop();
  await settled();
  assert.equal(abort.signal.aborted, true);

  const early = new AbortController();
  new Run(early).stop();
  assert.equal(early.signal.aborted, true);
});

async function startWorking() {
  const started = start();
  await started.claude.say(state("running"), init, working);
  started.seen.length = 0;
  return started;
}

const one = { id: "1", text: "one" };
const two = { id: "2", text: "two" };
const three = { id: "3", text: "three" };
const texts = (claude: FakeQuery) => claude.waiting.map(({ text }) => text);

test("hands waiting messages to Claude Code and says when Claude read them", async () => {
  const { run, claude, seen, reads } = await startWorking();
  run.queue([one]);
  run.queue([one, two]);
  await settled();
  assert.deepEqual(texts(claude), ["one", "two"]);
  await claude.read();
  assert.deepEqual(reads, [
    { messageIds: ["1"], text: "one", ownTurn: false },
    { messageIds: ["2"], text: "two", ownTurn: false },
  ]);
  assert.deepEqual(seen, []);
  run.queue([one, two, three]);
  await settled();
  assert.deepEqual(texts(claude), ["three"]);
});

test("keeps messages back until Claude has begun on the one that started the run", async () => {
  const { run, claude } = start();
  run.queue([one]);
  await claude.say(state("running"), init);
  assert.deepEqual(texts(claude), []);
  await claude.say(working);
  assert.deepEqual(texts(claude), ["one"]);
});

test("follows edits, removals and a new order until a message is read", async () => {
  const { run, claude } = await startWorking();
  run.queue([one, two, three]);
  await settled();
  run.queue([one, three]);
  await settled();
  assert.deepEqual(texts(claude), ["one", "three"]);
  run.queue([three, one]);
  await settled();
  assert.deepEqual(texts(claude), ["three", "one"]);
  run.queue([{ ...three, text: "3" }, one]);
  await settled();
  assert.deepEqual(texts(claude), ["3", "one"]);
  run.queue([]);
  await settled();
  assert.deepEqual(texts(claude), []);
});

test("never leaves an old version behind when changes come quickly", async () => {
  const { run, claude } = await startWorking();
  run.queue([one, two]);
  await settled();
  run.queue([two]);
  run.queue([two, three]);
  run.queue([three]);
  await settled();
  await settled();
  assert.deepEqual(texts(claude), ["three"]);
});

test("reports a message as read when taking it back comes too late", async () => {
  const { run, claude, reads } = await startWorking();
  run.queue([one]);
  await settled();
  claude.waiting = [];
  run.queue([]);
  await settled();
  assert.deepEqual(reads, [{ messageIds: ["1"], text: "one", ownTurn: false }]);
  run.queue([one]);
  await settled();
  assert.deepEqual(texts(claude), []);
});

test("takes every waiting message back before it turns down a request and stops Claude", async () => {
  const { run, claude, reads, ending } = await startWorking();
  run.queue([one, two]);
  await settled();
  run.stop(() => claude.asked.push("turn down"));
  run.queue([one, two, three]);
  await settled();
  assert.deepEqual(claude.asked, ["cancel one", "cancel two", "turn down", "interrupt"]);
  await claude.say(broken, state("idle"));
  assert.deepEqual(await ending, { reason: "stopped" });
  assert.deepEqual(reads, []);
  assert.deepEqual(texts(claude), []);
});

test("messages left when a reply ends open the next turn together", async () => {
  const { run, claude, reads, ending } = await startWorking();
  run.queue([one, two]);
  await settled();
  await claude.say(done);
  await claude.read();
  assert.deepEqual(reads, []);
  await claude.say(init);
  assert.deepEqual(reads, [{ messageIds: ["1", "2"], text: "one\ntwo", ownTurn: true }]);
  run.queue([three]);
  await settled();
  await claude.read();
  assert.deepEqual(reads[1], { messageIds: ["3"], text: "three", ownTurn: false });
  await claude.say(done, state("idle"));
  assert.deepEqual(await ending, { reason: "completed" });
});

test("stays open for a message sent just as Claude becomes idle", async () => {
  const { run, claude, reads, ending } = await startWorking();
  run.queue([one]);
  await claude.say(done, state("idle"));
  assert.equal(run.inbox.closed, false);
  await claude.say(state("running"));
  await claude.read();
  await claude.say(init, done, state("idle"));
  assert.deepEqual(await ending, { reason: "completed" });
  assert.equal(reads.length, 1);
});

test("closes once the last waiting message is taken back while idle", async () => {
  const { run, claude, ending } = await startWorking();
  run.queue([one]);
  await claude.say(done, state("idle"));
  run.queue([]);
  await settled();
  assert.deepEqual(await ending, { reason: "completed" });
});

test("leaves a message that comes after the run closed to the app", async () => {
  const { run, claude, reads, ending } = await startWorking();
  await claude.say(done, state("idle"));
  await ending;
  run.queue([one]);
  await settled();
  assert.deepEqual(texts(claude), []);
  assert.deepEqual(reads, []);
});

test("goes by the result when Claude Code doesn't say what it read", async () => {
  const { run, claude, reads } = await startWorking();
  run.queue([one]);
  await settled();
  const [{ uuid }] = claude.waiting;
  await claude.say({ ...done, user_message_uuids: [uuid] } as SDKMessage);
  assert.deepEqual(reads, [{ messageIds: ["1"], text: "one", ownTurn: false }]);
});

test("hands a message over again when its attachments change", async () => {
  const { run, claude, reads } = start();
  await claude.say(init, working);
  const attachments = [{ kind: "file" as const, name: "a.txt", path: "C:\\a.txt" }];
  run.queue([{ id: "1", text: "", attachments }]);
  await settled();
  run.queue([{ id: "1", text: "Look", attachments: [] }]);
  await settled();
  assert.deepEqual(
    claude.waiting.map(({ text }) => text),
    ["Look"],
  );
  run.queue([{ id: "1", text: "Look", attachments }]);
  await settled();
  await claude.read();
  assert.deepEqual(reads, [{ messageIds: ["1"], text: "Look", attachments, ownTurn: false }]);
});

test("tells a run that used up its budget from one that failed", async () => {
  const { claude, ending } = start();
  await claude.say(
    message({ type: "result", subtype: "error_max_budget_usd", is_error: true, errors: ["Reached maximum budget"] }),
  );
  claude.failOnExit = new Error("Reached maximum budget");
  claude.exit();
  assert.deepEqual(await ending, { reason: "limit" });
});

test("stops at a limit that was reached while Claude works", async () => {
  const { run, claude, ending } = start();
  await claude.say(init, working);
  run.stopAtLimit();
  await claude.say(done);
  await settled();
  claude.exit();
  assert.equal(claude.interrupts > 0, true);
  assert.deepEqual(await ending, { reason: "limit" });
});
