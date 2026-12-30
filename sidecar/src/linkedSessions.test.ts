import { strict as assert } from "node:assert";
import { test } from "node:test";
import { keptOf, linkedToolNames, linkedTools, messageSession, startSessions } from "./linkedSessions.ts";
import type { PermissionReply, SessionsReply } from "./protocol.ts";
import type { OwnAsk } from "./terminals.ts";

const work = ["Orders", "Prices", "Menu"].map((title) => ({ title, prompt: `Move ${title}` }));

function fakes(replies: SessionsReply[], answer: PermissionReply | null = null) {
  const requests: unknown[] = [];
  const asked: OwnAsk[] = [];
  return {
    requests,
    asked,
    askApp: async (request: unknown) => {
      requests.push(request);
      return replies[requests.length - 1];
    },
    askUser: async (ask: OwnAsk) => {
      asked.push(ask);
      return answer;
    },
  };
}

const outcome = ({ content, isError }: { content: { text: string }[]; isError: boolean }) => [content[0].text, isError];

test("starting sessions always asks, with every prompt on the card", async () => {
  const { requests, asked, askApp, askUser } = fakes(
    [{ ask: "Each in its own worktree" }, { text: "Started 3 sessions." }],
    { decision: "allow" },
  );
  assert.deepEqual(outcome(await startSessions(work, askApp, askUser)), ["Started 3 sessions.", false]);
  assert.deepEqual(asked, [
    {
      toolName: "mcp__tenhand__session_start",
      input: { sessions: work },
      title: "Start 3 sessions?",
      description: "Each in its own worktree",
    },
  ]);
  assert.deepEqual(requests, [
    { action: "start", sessions: work },
    { action: "start", sessions: work, allowed: true },
  ]);
});

test("the user is asked even when the app forgets to say what to ask", async () => {
  const { asked, askApp, askUser } = fakes([{}, { text: "Started." }], { decision: "allow" });
  await startSessions([work[0]], askApp, askUser);
  assert.equal(asked[0].title, "Start 1 session?");
});

test("the user can leave some out, but the card can't change or add any", async () => {
  const input = { keep: [0, 2, 9], sessions: [{ title: "Else", prompt: "Something else" }] };
  assert.deepEqual(keptOf(work, input), [work[0], work[2]]);
  const { requests, askApp, askUser } = fakes([{ ask: "x" }, { text: "Started 2 sessions." }], {
    decision: "allow",
    input,
  });
  const [text] = outcome(await startSessions(work, askApp, askUser));
  assert.equal(text, "Started 2 sessions.\nThe user chose not to start “Prices”.");
  assert.deepEqual(requests[1], { action: "start", sessions: [work[0], work[2]], allowed: true });
});

test("nothing starts when the app refuses, the user says no or leaves all out, or the session stops", async () => {
  const refused = fakes([{ error: "This session can't start others." }], { decision: "allow" });
  assert.deepEqual(outcome(await startSessions(work, refused.askApp, refused.askUser)), [
    "This session can't start others.",
    true,
  ]);
  assert.equal(refused.asked.length, 0);
  for (const answer of [
    { decision: "deny" },
    { decision: "allow", input: { keep: [] } },
    null,
  ] as (PermissionReply | null)[]) {
    const { requests, askApp, askUser } = fakes([{ ask: "x" }], answer);
    assert.equal((await startSessions(work, askApp, askUser)).isError, true);
    assert.equal(requests.length, 1);
  }
});

test("a message goes out by itself only when the app doesn't ask", async () => {
  const message = { session: "b", text: "The names changed" };
  const own = fakes([{ text: "Sent." }]);
  assert.deepEqual(outcome(await messageSession(message, own.askApp, own.askUser)), ["Sent.", false]);
  assert.equal(own.asked.length, 0);

  const other = fakes([{ ask: "Prices" }, { text: "Sent." }], { decision: "allow" });
  await messageSession(message, other.askApp, other.askUser);
  assert.deepEqual(other.asked, [
    {
      toolName: "mcp__tenhand__session_message",
      input: { session: "Prices", text: "The names changed" },
      title: "Send a message to “Prices”?",
    },
  ]);
  assert.deepEqual(other.requests[1], { action: "message", ...message, allowed: true });

  const denied = fakes([{ ask: "Prices" }], { decision: "deny" });
  assert.equal((await messageSession(message, denied.askApp, denied.askUser)).isError, true);
  assert.equal(denied.requests.length, 1);
});

test("a session that may not start others isn't offered the tool", () => {
  const names = (starts: boolean) =>
    linkedTools(
      "a",
      starts,
      () => {},
      async () => null,
    ).map(({ name }) => `mcp__tenhand__${name}`);
  assert.ok(!names(false).includes("mcp__tenhand__session_start"));
  for (const starts of [true, false]) assert.deepEqual(names(starts).sort(), linkedToolNames(starts).sort());
});
