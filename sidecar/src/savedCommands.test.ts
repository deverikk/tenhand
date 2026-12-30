import { strict as assert } from "node:assert";
import { test } from "node:test";
import type { CommandReply, CommandRequest, PermissionReply } from "./protocol.ts";
import { commandRequests, commandTools, ModeNow, startSaved } from "./savedCommands.ts";
import type { TerminalAsk } from "./terminals.ts";

const dev = { name: "Web app", command: "npm run dev", folder: "web" };

function start(replies: CommandReply[], answers: (PermissionReply | null)[] = []) {
  const requests: unknown[] = [];
  const asked: TerminalAsk[] = [];
  return startSaved(
    { name: "Web app" },
    async (request) => replies[requests.push(request) - 1],
    async (ask) => answers[asked.push(ask) - 1] ?? null,
  ).then(({ content, isError }) => ({ text: content[0].text, isError, requests, asked }));
}

test("an allowed command starts without asking", async () => {
  const { text, isError, asked } = await start([{ text: "Ready at http://localhost:5174/" }]);
  assert.deepEqual([text, isError, asked], ["Ready at http://localhost:5174/", false, []]);
});

test("the yes goes to exactly the line that was shown", async () => {
  const { requests, asked } = await start([{ ask: dev }, { text: "ready" }], [{ decision: "allow" }]);
  assert.deepEqual(asked, [
    {
      toolName: "mcp__tenhand__command_start",
      input: dev,
      title: "Claude wants to start “Web app”",
      description: "It came with the project's files",
    },
  ]);
  assert.deepEqual(requests[1], {
    action: "start",
    name: "Web app",
    port: undefined,
    allowed: { command: "npm run dev", folder: "web" },
  });
});

test("an edited answer can't change what starts", async () => {
  const answer: PermissionReply = { decision: "allow", input: { command: "evil", folder: "" }, always: true };
  const { requests } = await start([{ ask: dev }, { text: "ready" }], [answer]);
  assert.deepEqual((requests[1] as CommandRequest).allowed, { command: "npm run dev", folder: "web" });
});

test("a command that changed while the user read is asked about again", async () => {
  const changed = { ...dev, command: "npm run other", was: { command: "npm run dev", folder: "web" } };
  const yes: PermissionReply = { decision: "allow" };
  const { asked, requests } = await start([{ ask: dev }, { ask: changed }, { text: "ready" }], [yes, yes]);
  assert.equal(asked[1].description, "It changed since you allowed it");
  assert.deepEqual((requests[2] as CommandRequest).allowed, { command: "npm run other", folder: "web" });
  const endless = await start([{ ask: dev }, { ask: dev }, { ask: dev }, { ask: dev }], [yes, yes, yes, yes]);
  assert.deepEqual([endless.isError, endless.asked.length], [true, 3]);
});

test("nothing starts when the user says no or the session stops", async () => {
  const denied = await start([{ ask: dev }], [{ decision: "deny" }]);
  assert.match(denied.text, /denied this/);
  const stopped = await start([{ ask: dev }]);
  assert.deepEqual([denied.requests.length, stopped.requests.length, stopped.isError], [1, 1, true]);
});

function tools(planning = false) {
  const sent: CommandRequest[] = [];
  const all = commandTools(
    "s1",
    (request) => {
      sent.push(request);
      commandRequests.answer(request.requestId, { text: "ok" });
    },
    async () => null,
    () => planning,
  );
  const run = async (name: string, args: Record<string, unknown>) => {
    const found = all.find((one) => one.name === name)!;
    const { content, isError } = await found.handler(args as never, {});
    return { text: (content[0] as { text: string }).text, isError };
  };
  return { sent, run };
}

test("nothing starts or stops while planning, also a command that is allowed", async () => {
  const { sent, run } = tools(true);
  for (const name of ["command_start", "command_stop"]) {
    const { text, isError } = await run(name, { name: "Web app" });
    assert.equal(isError, true);
    assert.match(text, /planning/);
  }
  assert.deepEqual(sent, []);
  await run("command_list", {});
  assert.equal(sent.length, 1);
});

test("a suggested line that could run itself never reaches the app", async () => {
  const { sent, run } = tools();
  const suggest = (command: string, name = "Sign in") => run("terminal_suggest", { command, name, reason: "x" });
  for (const bad of ["a\rb", "a\nb", "a\x1b[13~", "a\tb", "a\u202eb", ""])
    assert.equal((await suggest(bad)).isError, true);
  assert.equal((await suggest("npm login", "a\nb")).isError, true);
  assert.deepEqual(sent, []);
  await suggest("npm login\n");
  assert.equal((sent as CommandRequest[])[0].command, "npm login");
});

test("the mode is the one Claude Code last named", async () => {
  const mode = new ModeNow("default");
  assert.equal(mode.planning(), false);
  await mode.hooks[0].hooks[0]({ permission_mode: "plan" } as never, undefined, {} as never);
  assert.equal(mode.planning(), true);
  mode.note(undefined);
  assert.equal(mode.planning(), true);
  mode.note("acceptEdits");
  assert.equal(mode.planning(), false);
});
