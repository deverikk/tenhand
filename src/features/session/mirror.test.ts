import { describe, expect, it, vi } from "vitest";
import { applyMirrored, mirrored } from "./mirror";

const told = vi.hoisted(() => [] as unknown[][]);

vi.mock("../../core/ownWindow", () => ({ ownWindow: null, tellWindow: (...args: unknown[]) => told.push(args) }));
vi.mock("../../core/ownWindows", () => ({
  ownWindows: {
    all: () => [
      { sessionId: "a", pane: null, label: "own-a" },
      { sessionId: "a", pane: "terminal", label: "own-a-terminal" },
      { sessionId: "b", pane: null, label: "own-b" },
    ],
  },
}));

describe("changes made in every window", () => {
  it("makes a change here and in the session's own windows only", () => {
    const set = vi.fn();
    const store = mirrored("one", { set, read: () => 1 }, ["set"]);
    store.set("a", 2);
    expect(set).toHaveBeenCalledWith("a", 2);
    const change = { store: "one", name: "set", args: ["a", 2] };
    expect(told.splice(0)).toEqual([
      ["own-a", "mirror", change],
      ["own-a-terminal", "mirror", change],
    ]);
    expect(store.read()).toBe(1);
  });

  it("passes a change on without sending it back", () => {
    const set = vi.fn();
    mirrored("two", { set }, ["set"]);
    const change = { store: "two", name: "set", args: ["a"] };
    applyMirrored(change, "own-a");
    expect(set).toHaveBeenCalledTimes(1);
    expect(told.splice(0)).toEqual([["own-a-terminal", "mirror", change]]);
  });

  it("only makes changes that are shared", () => {
    const wipe = vi.fn();
    mirrored("three", { wipe }, []);
    applyMirrored({ store: "three", name: "wipe", args: ["a"] }, "own-a");
    expect(wipe).not.toHaveBeenCalled();
  });
});
