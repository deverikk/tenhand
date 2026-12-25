import { describe, expect, it } from "vitest";
import { readOwnWindow, windowLabel } from "./ownWindow";

describe("windows of their own", () => {
  it("knows the main window by its plain address", () => {
    expect(readOwnWindow("")).toBeNull();
    expect(readOwnWindow("?pane=diff")).toBeNull();
  });

  it("reads what it shows", () => {
    expect(readOwnWindow("?session=a-1")).toEqual({ sessionId: "a-1", pane: null, label: "own-a-1" });
    expect(readOwnWindow("?session=a-1&pane=terminal")).toEqual({
      sessionId: "a-1",
      pane: "terminal",
      label: "own-a-1-terminal",
    });
  });

  it("only uses characters a window's name may have", () => {
    expect(windowLabel("a b/c", null)).toBe("own-a_b_c");
  });
});
