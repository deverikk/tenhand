import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { Inbox, Run, type RunningQuery } from "./run.ts";

const message = (fields: object) => fields as SDKMessage;
const state = (state: string) => message({ type: "system", subtype: "session_state_changed", state });
const tasks = (...ids: string[]) =>
  message({ type: "system", subtype: "background_tasks_changed", tasks: ids.map((task_id) => ({ task_id })) });
const init = message({ type: "system", subtype: "init" });
const done = message({ type: "result", subtype: "success", is_error: false, result: "Done." });
const refused = message({ type: "result", subtype: "success", is_error: true, result: "No such model" });
const broken = message({ type: "result", subtype: "error_during_execution", is_error: true, errors: ["a", "b"] });

const settled = () => new Promise<void>((resolve) => setImmediate(resolve));

/** Stands in for a Claude Code process: it says what the test tells it to, and exits once its input closes. */
class FakeQuery implements RunningQuery {
  interrupts = 0;
  failOnExit?: Error;
  interruptFails = false;
  #said: SDKMessage[] = [];
  #exited = false;
  #wake = () => {};

  constructor(inbox: Inbox) {
    void (async () => {
      for await (const _ of inbox);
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

  async interrupt() {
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
  const run = new Run(abort);
  run.inbox.send("hi");
  const claude = new FakeQuery(run.inbox);
  const seen: SDKMessage[] = [];
  const ending = run.follow(claude, (message) => seen.push(message));
  return { abort, run, claude, seen, ending };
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
