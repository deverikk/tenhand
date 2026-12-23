import { describe, expect, it } from "vitest";
import { newTurn, type TurnStatus } from "./messages";
import { goOnAfter, replaceFrom, replaceNote } from "./replace";

const turns = [{ id: "a", lastUuid: "1" }, { id: "b", lastUuid: "2" }, { id: "c" }, { id: "d" }];

describe("replacing a message", () => {
  it("goes on from the end of the reply before it", () => {
    expect(replaceFrom(turns, "b")).toEqual({ kind: "here", resumeAt: "1", later: 2 });
    expect(replaceFrom(turns, "c")).toEqual({ kind: "here", resumeAt: "2", later: 1 });
  });

  it("needs a new session for the first message", () => {
    expect(replaceFrom(turns, "a")).toEqual({ kind: "newSession", later: 3 });
  });

  it("says why when there is no point to go back to", () => {
    expect(replaceFrom(turns, "d").kind).toBe("no");
    expect(replaceFrom(turns, "gone").kind).toBe("no");
  });

  it("says what is replaced", () => {
    expect(replaceNote({ kind: "here", resumeAt: "1", later: 2 })).toBe("Replaces 2 later messages");
    expect(replaceNote({ kind: "here", resumeAt: "1", later: 1 })).toBe("Replaces 1 later message");
    expect(replaceNote({ kind: "here", resumeAt: "1", later: 0 })).toBe("");
  });
});

describe("going on after a turn ended early", () => {
  const ended = (status: TurnStatus) => ({ ...newTurn("Run the tests"), status });

  it("depends on whether Claude ever got the message", () => {
    expect(goOnAfter(ended("stopped"), true)).toBe("stopped");
    expect(goOnAfter(ended("failed"), true)).toBe("failed");
    expect(goOnAfter(ended("failed"), false)).toBe("neverStarted");
  });

  it("offers nothing while Claude works or once it is done", () => {
    expect(goOnAfter(ended("running"), true)).toBeNull();
    expect(goOnAfter(ended("done"), true)).toBeNull();
    expect(goOnAfter(undefined, true)).toBeNull();
  });
});
