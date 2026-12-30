import { beforeEach, describe, expect, it } from "vitest";
import type { ChannelEvent } from "./feature";
import { createWakeups, soonest, type Wakeup } from "./wakeups";

const MINUTE = 60_000;
const NOW = new Date("2026-03-02T10:00:00").getTime();

const event = (type: string, payload: object) =>
  ({ type, payload: { sessionId: "a", ...payload } }) as unknown as ChannelEvent;
const said = (message: object) => event("session.message", { message: { parent_tool_use_id: null, ...message } });
const init = said({ type: "system", subtype: "init" });
const started = event("session.started", {});
const ended = event("session.ended", { reason: "completed" });

function setup() {
  const seen = {
    now: NOW,
    busy: false,
    refuse: "",
    kept: [] as readonly Wakeup[],
    woken: [] as string[],
    failed: [] as string[],
  };
  const wakeups = createWakeups({
    now: () => seen.now,
    get: () => seen.kept,
    set: (_, next) => (seen.kept = next),
    busy: () => seen.busy,
    mode: () => "acceptEdits",
    async wake(_, { prompt }) {
      if (seen.refuse) throw new Error(seen.refuse);
      seen.woken.push(prompt);
    },
    failed: (_, problem) => seen.failed.push(problem),
  });
  const use = (name: string, input: object, result: object, isError = false) => {
    wakeups.handle(said({ type: "assistant", message: { content: [{ type: "tool_use", id: "t", name, input }] } }));
    const content = [{ type: "tool_result", tool_use_id: "t", is_error: isError }];
    wakeups.handle(said({ type: "user", message: { content }, tool_use_result: result }));
  };
  const sleep = (minutes: number, prompt = "/loop check") =>
    use("ScheduleWakeup", { prompt, reason: "The build runs" }, { scheduledFor: seen.now + minutes * MINUTE });
  const repeatEvery = (cron: string, more: object = {}) =>
    use("CronCreate", { cron, prompt: "look" }, { id: "job", humanSchedule: "Often", ...more });
  const say = (...events: ChannelEvent[]) => events.forEach(wakeups.handle);
  return { wakeups, seen, use, sleep, repeatEvery, say };
}

let app: ReturnType<typeof setup>;
beforeEach(() => {
  app = setup();
  app.say(started, init);
});

describe("a session that sets its own pace", () => {
  it("wakes once when its time has come", async () => {
    app.sleep(5);
    app.say(ended);
    await app.wakeups.look(["a"]);
    expect(app.seen.woken).toEqual([]);
    app.seen.now += 5 * MINUTE;
    await Promise.all([app.wakeups.look(["a"]), app.wakeups.look(["a"])]);
    await app.wakeups.look(["a"]);
    expect(app.seen.woken).toEqual(["/loop check"]);
    expect(app.seen.kept).toEqual([]);
  });

  it("still counts as sleeping until it has started", async () => {
    app.sleep(1);
    app.say(ended);
    app.seen.now += MINUTE;
    const waking = app.wakeups.look(["a"]);
    expect(app.seen.kept).toHaveLength(1);
    await waking;
    expect(app.seen.kept).toEqual([]);
  });

  it("keeps only the latest time, and how it asks for permission", () => {
    app.sleep(5);
    app.sleep(9, "/loop again");
    expect(app.seen.kept).toMatchObject([{ at: NOW + 9 * MINUTE, prompt: "/loop again", mode: "acceptEdits" }]);
  });

  it("ends when it says so", () => {
    app.sleep(5);
    app.use("ScheduleWakeup", { stop: true }, { scheduledFor: 0, stopped: true });
    expect(app.seen.kept).toEqual([]);
  });

  it("isn't woken by an answer that failed or a subagent's", () => {
    app.use("ScheduleWakeup", { prompt: "x" }, { scheduledFor: NOW + MINUTE }, true);
    const content = [{ type: "tool_use", id: "s", name: "ScheduleWakeup", input: { prompt: "x" } }];
    app.say(said({ type: "assistant", parent_tool_use_id: "agent", message: { content } }));
    const answer = [{ type: "tool_result", tool_use_id: "s" }];
    app.say(said({ type: "user", message: { content: answer }, tool_use_result: { scheduledFor: NOW + MINUTE } }));
    expect(app.seen.kept).toEqual([]);
  });

  it("puts words only its own process knows into ones that work from outside", () => {
    app.sleep(5, "<<autonomous-loop-dynamic>>");
    expect(app.seen.kept[0].prompt).toBe("/loop");
  });
});

describe("a process that is still open", () => {
  it("wakes by itself, so nobody else does", async () => {
    app.sleep(5);
    app.seen.busy = true;
    app.seen.now += 5 * MINUTE;
    await app.wakeups.look(["a"]);
    app.say(init, ended);
    app.seen.busy = false;
    await app.wakeups.look(["a"]);
    expect(app.seen.woken).toEqual([]);
    expect(app.seen.kept).toEqual([]);
  });

  it("still has to be woken after a turn that began for another reason", async () => {
    app.sleep(5);
    app.seen.now += 5 * MINUTE;
    app.say(said({ type: "system", subtype: "task_notification" }), init);
    app.say(event("session.messagesRead", { ownTurn: true }), init, ended);
    await app.wakeups.look(["a"]);
    expect(app.seen.woken).toEqual(["/loop check"]);
  });
});

describe("a job at fixed times", () => {
  it("comes back, once for all it missed", async () => {
    app.repeatEvery("*/5 * * * *");
    app.say(ended);
    app.seen.now += 62 * MINUTE;
    await app.wakeups.look(["a"]);
    expect(app.seen.woken).toEqual(["look"]);
    expect(app.seen.kept).toMatchObject([{ at: NOW + 65 * MINUTE }]);
  });

  it("ends when it is deleted or too old", async () => {
    app.repeatEvery("*/5 * * * *", { maxAgeMs: 7 * MINUTE });
    app.seen.now += 5 * MINUTE;
    await app.wakeups.look(["a"]);
    expect(app.seen.kept).toEqual([]);
    app.repeatEvery("*/5 * * * *");
    app.use("CronDelete", { id: "job" }, { id: "job" });
    expect(app.seen.kept).toEqual([]);
  });
});

describe("a session that can't be woken", () => {
  beforeEach(() => {
    app.sleep(1);
    app.say(ended);
    app.seen.now += MINUTE;
    app.seen.refuse = "Its worktree isn't there anymore.";
  });

  it("says why once, and waits for you", async () => {
    await app.wakeups.look(["a"]);
    await app.wakeups.look(["a"]);
    expect(app.seen.failed).toEqual(["Its worktree isn't there anymore."]);
    expect(app.seen.kept).toMatchObject([{ problem: "Its worktree isn't there anymore." }]);
    app.seen.refuse = "";
    await app.wakeups.wakeNow("a");
    expect(app.seen.woken).toEqual(["/loop check"]);
    expect(app.seen.kept).toEqual([]);
  });

  it("goes nowhere once its loop is stopped", async () => {
    app.wakeups.stop("a");
    app.seen.refuse = "";
    await app.wakeups.look(["a"]);
    expect(app.seen.woken).toEqual([]);
  });
});

it("finds the wake-up that comes first", () => {
  const one = { at: 5 } as Wakeup;
  expect(soonest([{ at: 9 } as Wakeup, one])).toBe(one);
  expect(soonest([])).toBeNull();
});
