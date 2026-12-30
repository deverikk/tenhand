import { describe, expect, it } from "vitest";
import { createSearch, foldsAround, placesOf } from "./findInChat";
import { messageText } from "./linkedText";
import { newTurn, type Turn } from "./messages";
import type { ToolCall } from "./ToolCard";

const step = (id: string, name: string, more: Partial<ToolCall> = {}): ToolCall => ({
  kind: "tool",
  id,
  name,
  summary: "",
  status: "done",
  ...more,
});

const turn: Turn = {
  ...newTurn("Why do numbers sort wrong? Numbers!"),
  id: "t",
  items: [
    { kind: "text", text: "The **num**bers aren't [padded](https://numbers.dev)." },
    step("r", "Read", { input: { file_path: "numbers.ts" }, output: "const numbers = 1; // numbers" }),
    step("g", "Grep", { output: "No files found" }),
    { kind: "prompt", text: "And the numbers in quotes" },
  ],
};

const search = createSearch();
const found = (query: string, steps = false) => search([turn], query, steps).map(({ block, nth }) => `${block}:${nth}`);

describe("finding in a chat", () => {
  it("looks in messages and answers as they are read", () => {
    expect(found("numbers")).toEqual(["prompt:0", "prompt:1", "0:0", "3:0"]);
    expect(found("numbers.dev")).toEqual([]);
    expect(found("  ")).toEqual([]);
  });

  it("counts each step once, and only when asked", () => {
    expect(found("numbers", true)).toEqual(["prompt:0", "prompt:1", "0:0", "r:0", "3:0"]);
    expect(found("no files", true)).toEqual(["g:0"]);
  });

  it("finds places that don't overlap", () => {
    expect(placesOf("aAaa", "aa")).toEqual([0, 2]);
    expect(placesOf("abc", "")).toEqual([]);
  });

  it("knows which folds a step is behind", () => {
    expect(foldsAround(turn, "g", "normal")).toEqual([`${turn.id}/r/steps`, "g"]);
    expect(foldsAround(turn, "g", "everything")).toEqual(["g"]);
    expect(foldsAround({ ...turn, items: [step("e", "Edit")] }, "e", "normal")).toEqual(["e"]);
  });

  it("knows which fold hides something Claude said along the way", () => {
    const items = [
      { kind: "text" as const, text: "Looking" },
      step("e", "Edit"),
      { kind: "text" as const, text: "Done" },
    ];
    expect(foldsAround({ ...turn, items }, "0", "summary")).toEqual([`${turn.id}/0/work`]);
    expect(foldsAround({ ...turn, items }, "2", "summary")).toEqual([]);
    expect(foldsAround({ ...turn, items }, "0", "normal")).toEqual([]);
  });
});

it("finds a message from another session as it is shown", () => {
  const search = createSearch();
  const turns = [newTurn(messageText({ id: "b", title: "Prices" }, "Use the new names"))];
  expect(search(turns, "new names", false)).toHaveLength(1);
  expect(search(turns, "not from the user", false)).toHaveLength(0);
});
