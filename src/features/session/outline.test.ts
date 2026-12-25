import { describe, expect, it } from "vitest";
import { newTurn } from "./messages";
import { chaptersOf, stepFrom } from "./outline";

describe("the outline of a session", () => {
  it("lists what was said and what came of it", () => {
    const edit = { kind: "tool" as const, id: "e", name: "Edit", summary: "", status: "done" as const };
    const first = { ...newTurn("Fix  the\nsorting"), status: "done" as const, items: [edit] };
    const second = { ...newTurn("Now quotes"), status: "failed" as const };
    const [a, b] = chaptersOf([first, second], Date.now());
    expect([a.said, a.outcome]).toEqual(["Fix the sorting", "1 file changed"]);
    expect(b.outcome).toBe("Failed");
  });
});

describe("stepping through messages", () => {
  it("goes to the start of a long answer first", () => {
    expect(stepFrom(3, true, -1, 9)).toBe(3);
    expect(stepFrom(3, false, -1, 9)).toBe(2);
    expect(stepFrom(3, true, 1, 9)).toBe(4);
  });

  it("stops at both ends", () => {
    expect(stepFrom(0, false, -1, 9)).toBe(0);
    expect(stepFrom(8, false, 1, 9)).toBe(8);
  });
});
