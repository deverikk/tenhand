import { createRoot } from "solid-js";
import { beforeEach, describe, expect, it } from "vitest";
import type { ChannelEvent } from "./feature";
import { createQueues, inGroup, placed, removeLabel, sendLabel, type QueuedMessage, type SavedMessage } from "./queue";

const event = (type: string, payload: object) => ({ type, payload }) as ChannelEvent;
const started = event("session.started", { sessionId: "a" });
const ended = (reason: string) => event("session.ended", { sessionId: "a", reason });
const read = (...messageIds: string[]) =>
  event("session.messagesRead", { sessionId: "a", messageIds, text: "", ownTurn: false });
const exited = event("sidecar.exited", { code: 1, error: null, restarting: true });

/** Stands in for the app around the queue, with one session "a". */
function setup() {
  const seen = {
    running: true,
    paused: false,
    refuseStop: false,
    saved: [] as SavedMessage[],
    handed: [] as string[],
    stops: 0,
    sent: [] as string[],
  };
  const queues = createRoot(() =>
    createQueues({
      running: () => seen.running,
      paused: () => seen.paused,
      save: (_, messages) => (seen.saved = messages),
      hand: (_, messages) => (seen.handed = messages.map(({ text }) => text)),
      async interrupt() {
        if (seen.refuseStop) throw new Error("not connected");
        seen.stops++;
      },
      endedBy: () => "failed",
      start(_, { text }) {
        seen.sent.push(text);
        seen.running = true;
      },
    }),
  );
  const end = (reason: string, stopping = false) => {
    seen.running = false;
    queues.handle(ended(reason), stopping);
  };
  const texts = () => queues.messages("a").map(({ text }) => text);
  const unsent = () => inGroup(queues.messages("a"), "unsent").map(({ text }) => text);
  return { queues, seen, end, texts, unsent };
}

let app: ReturnType<typeof setup>;
beforeEach(() => (app = setup()));

describe("messages sent while Claude works", () => {
  it("are saved and handed over in order", () => {
    const { queues, seen } = app;
    queues.handle(started);
    queues.add("a", "one");
    queues.add("a", "two");
    expect(seen.handed).toEqual(["one", "two"]);
    expect(seen.saved.map(({ text }) => text)).toEqual(["one", "two"]);
  });

  it("wait for a session that is still starting", () => {
    const { queues, seen } = app;
    queues.add("a", "one");
    expect(seen.handed).toEqual([]);
    queues.handle(started);
    expect(seen.handed).toEqual(["one"]);
  });

  it("leave the list only once Claude has read them", () => {
    const { queues, seen, texts } = app;
    queues.handle(started);
    const one = queues.add("a", "one");
    queues.add("a", "two");
    expect(texts()).toEqual(["one", "two"]);
    queues.handle(read(one));
    expect(texts()).toEqual(["two"]);
    expect(seen.saved.map(({ text }) => text)).toEqual(["two"]);
  });

  it("aren't read while they are being edited", () => {
    const { queues, seen } = app;
    queues.handle(started);
    const one = queues.add("a", "one");
    queues.add("a", "two");
    queues.edit("a", one);
    expect(seen.handed).toEqual(["two"]);
    queues.saveEdit("a", one, "first", []);
    expect(seen.handed).toEqual(["first", "two"]);
  });

  it("go out when saved after Claude finished during the edit", () => {
    const { queues, seen, end } = app;
    queues.handle(started);
    const one = queues.add("a", "one");
    queues.edit("a", one);
    end("completed");
    queues.keepStranded();
    expect(seen.sent).toEqual([]);
    queues.saveEdit("a", one, "first", []);
    expect(seen.sent).toEqual(["first"]);
  });

  it("follow a new order, a removal and an undo", () => {
    const { queues, seen } = app;
    queues.handle(started);
    queues.add("a", "one");
    const two = queues.add("a", "two");
    expect(queues.move("a", two, -1)).toBe(1);
    expect(seen.handed).toEqual(["two", "one"]);
    expect(queues.move("a", two, -1)).toBeNull();
    const removed = { ...queues.messages("a")[0] };
    queues.remove("a", two);
    expect(seen.handed).toEqual(["one"]);
    queues.restore("a", removed, 0);
    expect(seen.handed).toEqual(["two", "one"]);
  });

  it("start the next reply when the run closed before reading them", () => {
    const { queues, seen, end, texts } = app;
    queues.handle(started);
    queues.add("a", "one");
    queues.add("a", "two");
    end("completed");
    expect(seen.sent).toEqual(["one"]);
    expect(texts()).toEqual(["two"]);
    queues.handle(started);
    expect(seen.handed).toEqual(["two"]);
  });
});

describe("held messages", () => {
  it("go out one at a time, each after the reply before it", () => {
    const { queues, seen, end } = app;
    queues.handle(started);
    queues.add("a", "one", true);
    queues.add("a", "two", true);
    expect(seen.handed).toEqual([]);
    end("completed");
    expect(seen.sent).toEqual(["one"]);
    queues.handle(started);
    expect(seen.handed).toEqual([]);
    end("completed");
    expect(seen.sent).toEqual(["one", "two"]);
  });

  it("stay behind the messages for the current step and can change groups", () => {
    const { queues, seen, texts } = app;
    queues.handle(started);
    const later = queues.add("a", "later", true);
    queues.add("a", "soon");
    expect(texts()).toEqual(["soon", "later"]);
    queues.place("a", later, "step", 0);
    expect(seen.handed).toEqual(["later", "soon"]);
  });
});

describe("a reply that ends early", () => {
  it.each(["stopped", "failed"])("keeps every message and sends none when it %s", (reason) => {
    const { queues, seen, end, unsent } = app;
    queues.handle(started);
    queues.add("a", "one");
    queues.add("a", "two", true);
    end(reason);
    expect(seen.sent).toEqual([]);
    expect(unsent()).toEqual(["one", "two"]);
    expect(queues.endedBy("a")).toBe(reason);
    expect(seen.saved).toHaveLength(2);
  });

  it("sends nothing after Stop, even when the reply was already done", () => {
    const { queues, seen, end, unsent } = app;
    queues.handle(started);
    queues.add("a", "one");
    end("completed", true);
    expect(seen.sent).toEqual([]);
    expect(unsent()).toEqual(["one"]);
    expect(queues.endedBy("a")).toBe("stopped");
  });

  it("doesn't slip unsent messages into the next reply", () => {
    const { queues, seen, end } = app;
    queues.handle(started);
    queues.add("a", "one");
    end("stopped");
    seen.running = true;
    queues.handle(started);
    expect(seen.handed).toEqual([]);
    queues.add("a", "new");
    expect(seen.handed).toEqual(["new"]);
    end("completed");
    expect(seen.sent).toEqual(["new"]);
  });

  it("sends or removes them when asked", () => {
    const { queues, seen, end, texts } = app;
    queues.handle(started);
    queues.add("a", "one");
    queues.add("a", "two");
    end("stopped");
    queues.sendUnsent("a");
    expect(seen.sent).toEqual(["one"]);
    queues.handle(started);
    expect(seen.handed).toEqual(["two"]);
    end("stopped");
    queues.removeUnsent("a");
    expect(texts()).toEqual([]);
    expect(seen.saved).toEqual([]);
  });

  it("keeps messages when the connection is lost or the reply never started", () => {
    const { queues, seen, unsent } = app;
    queues.handle(started);
    queues.add("a", "one");
    seen.running = false;
    queues.handle(exited);
    expect(unsent()).toEqual(["one"]);

    const other = setup();
    other.queues.add("a", "while the worktree is made");
    other.seen.running = false;
    other.queues.keepStranded();
    expect(other.unsent()).toEqual(["while the worktree is made"]);
  });

  it("brings saved messages back unsent", () => {
    const { queues, seen, unsent } = app;
    seen.running = false;
    queues.load([{ sessionId: "a", messages: [{ id: "1", text: "one", held: false, attachments: [] }] }]);
    expect(unsent()).toEqual(["one"]);
    expect(queues.endedBy("a")).toBe("closed");
    expect(seen.sent).toEqual([]);
  });

  it("waits out a plan limit and goes on by itself", () => {
    const { queues, seen, unsent } = app;
    queues.handle(started);
    queues.add("a", "one");
    seen.paused = true;
    queues.handle(ended("failed"));
    queues.add("a", "two");
    queues.handle(exited);
    queues.keepStranded();
    expect(unsent()).toEqual([]);
    expect(seen.sent).toEqual([]);
    seen.paused = false;
    queues.handle(started);
    expect(seen.handed).toEqual(["one", "two"]);
  });
});

describe("stop and send now", () => {
  it("sends only the chosen message and leaves the rest in line", async () => {
    const { queues, seen, end, texts } = app;
    queues.handle(started);
    queues.add("a", "one");
    const two = queues.add("a", "two");
    seen.handed = [];
    await queues.sendNow("a", two);
    expect(seen.stops).toBe(1);
    expect(seen.handed).toEqual([]);
    end("stopped");
    expect(seen.sent).toEqual(["two"]);
    expect(texts()).toEqual(["one"]);
    queues.handle(started);
    expect(seen.handed).toEqual(["one"]);
  });

  it("still sends a message Claude read just before it stopped", async () => {
    const { queues, seen, end } = app;
    queues.handle(started);
    const one = queues.add("a", "one");
    await queues.sendNow("a", one);
    expect(queues.rereads("a", [one])).toBe(true);
    queues.handle(read(one));
    end("stopped");
    expect(seen.sent).toEqual(["one"]);
  });

  it("puts the message back in line when Claude can't be stopped", async () => {
    const { queues, seen } = app;
    queues.handle(started);
    const one = queues.add("a", "one", true);
    seen.refuseStop = true;
    await expect(queues.sendNow("a", one)).rejects.toThrow("not connected");
    expect(seen.handed).toEqual(["one"]);
  });

  it("keeps the message when the connection is lost while stopping", async () => {
    const { queues, seen, unsent } = app;
    queues.handle(started);
    const one = queues.add("a", "one");
    await queues.sendNow("a", one);
    seen.running = false;
    queues.handle(exited);
    expect(seen.sent).toEqual([]);
    expect(unsent()).toEqual(["one"]);
  });
});

describe("the order of messages", () => {
  const message = (id: string, held = false): QueuedMessage => ({ id, text: id, attachments: [], held, unsent: false });

  it("moves a message to a place in either group", () => {
    const list = [message("1"), message("2"), message("3", true)];
    expect(placed(list, "2", "step", 0).map(({ id }) => id)).toEqual(["2", "1", "3"]);
    const held = placed(list, "1", "held", 1);
    expect(held.map(({ id, held }) => [id, held])).toEqual([
      ["2", false],
      ["3", true],
      ["1", true],
    ]);
  });

  it("names the buttons by how many there are", () => {
    expect([1, 2, 3].map(sendLabel)).toEqual(["Send", "Send both", "Send all"]);
    expect([1, 2, 3].map(removeLabel)).toEqual(["Remove", "Remove both", "Remove all"]);
  });
});

describe("messages with attachments", () => {
  const picture = { kind: "image" as const, name: "a.png", path: "C:\\a.png" };

  it("are saved and changed with them, also without words", () => {
    const { queues, seen } = app;
    queues.handle(started);
    const id = queues.add("a", "", false, [picture]);
    expect(seen.saved[0].attachments).toEqual([picture]);
    queues.saveEdit("a", id, "never mind", []);
    expect(seen.saved[0]).toMatchObject({ text: "never mind", attachments: [] });
  });
});

describe("messages for a session at its spending limit", () => {
  it("wait until the limit is raised", () => {
    const { queues, seen, end, texts, unsent } = app;
    queues.handle(started);
    queues.add("a", "one");
    seen.paused = true;
    end("limit");
    queues.add("a", "two");
    expect(seen.sent).toEqual([]);
    expect(texts()).toEqual(["one", "two"]);
    expect(unsent()).toEqual([]);
    seen.paused = false;
    queues.settle("a");
    expect(seen.sent).toEqual(["one"]);
  });
});
