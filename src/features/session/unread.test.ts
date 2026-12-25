import { beforeEach, describe, expect, it } from "vitest";
import type { ChannelEvent } from "./feature";
import { createUnread } from "./unread";

const event = (type: string, payload: object = {}) => ({ v: 1, ts: 0, type, payload }) as unknown as ChannelEvent;
const ended = (sessionId: string, reason = "completed") => event("session.ended", { sessionId, reason });

describe("unread sessions", () => {
  let onScreen: string | null;
  let focused: boolean;
  let working: Set<string>;
  let marks: Set<string>;
  let unread: ReturnType<typeof createUnread>;

  beforeEach(() => {
    onScreen = "a";
    focused = true;
    working = new Set();
    marks = new Set();
    unread = createUnread({
      onScreen: () => (onScreen ? [onScreen] : []),
      focused: () => focused,
      working: (id) => working.has(id),
      save: async (id, mark) => void (mark ? marks.add(id) : marks.delete(id)),
    });
  });

  it("marks a session that finishes or fails while another one is open", () => {
    unread.handle(ended("b"));
    unread.handle(ended("c", "failed"));
    expect([...marks]).toEqual(["b", "c"]);
  });

  it("leaves the session you are looking at alone", () => {
    unread.handle(ended("a"));
    expect(marks.size).toBe(0);
  });

  it("marks the open session when another window is in front, until you return", () => {
    focused = false;
    unread.handle(ended("a"));
    unread.look();
    expect([...marks]).toEqual(["a"]);
    focused = true;
    unread.look();
    expect(marks.size).toBe(0);
  });

  it("leaves out a session you stopped, and one that goes on", () => {
    unread.handle(ended("b", "stopped"));
    working.add("c");
    unread.handle(ended("c"));
    expect(marks.size).toBe(0);
  });

  it("marks what was working when the connection was lost", () => {
    unread.handle(event("session.started", { sessionId: "a" }));
    unread.handle(event("session.started", { sessionId: "b" }));
    unread.handle(event("session.started", { sessionId: "c" }));
    unread.handle(ended("c", "stopped"));
    unread.handle(event("sidecar.exited"));
    expect([...marks]).toEqual(["b"]);
  });

  it("keeps a mark set by hand on the open session until you come back to it", async () => {
    await unread.mark("a", true);
    unread.look();
    expect([...marks]).toEqual(["a"]);
    onScreen = "b";
    unread.look();
    onScreen = "a";
    unread.look();
    expect(marks.size).toBe(0);
  });
});
