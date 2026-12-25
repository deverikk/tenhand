import { describe, expect, it } from "vitest";
import { parseWindows } from "./ownWindows";

describe("windows to open again", () => {
  it("reads sessions and panes", () => {
    const saved = [
      { sessionId: "a", pane: null },
      { sessionId: "b", pane: "terminal" },
    ];
    expect(parseWindows(JSON.stringify(saved))).toEqual(saved);
  });

  it("leaves out anything damaged", () => {
    expect(parseWindows('[{"sessionId":1,"pane":null},{"sessionId":"a"},null]')).toEqual([]);
    for (const raw of [null, "{", "{}"]) expect(parseWindows(raw)).toEqual([]);
  });
});
