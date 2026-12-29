import { describe, expect, it } from "vitest";
import { foldsOf, nextDetail, parseDetail, workLabel } from "./folding";
import type { TurnItem } from "./messages";
import type { ToolCall } from "./ToolCard";

const tool = (id: string, name: string, more: Partial<ToolCall> = {}): ToolCall => ({
  kind: "tool",
  id,
  name,
  summary: "",
  status: "done",
  ...more,
});
const text = (value: string): TurnItem => ({ kind: "text", text: value });
const edit = (id: string, file: string, more: Partial<ToolCall> = {}) =>
  tool(id, "Edit", { input: { file_path: file }, ...more });
const labels = (items: TurnItem[]) => foldsOf(items, "summary").map(({ id, label }) => [id, label]);

describe("a summary of a turn", () => {
  it("leaves the answer and folds what came before it", () => {
    const items = [text("Let me look"), tool("r", "Read"), edit("e", "a.ts"), tool("t", "Bash"), text("Fixed.")];
    expect(labels(items)).toEqual([["0/work", "Changed 1 file, read 1 file, ran 1 command"]]);
  });

  it("keeps an answer that has more than one part", () => {
    const items = [tool("r", "Read"), text("One"), text("Two")];
    expect(foldsOf(items, "summary")[0].items).toHaveLength(1);
  });

  it("keeps the last words when a step came after them", () => {
    const [fold, ...rest] = foldsOf(
      [text("Trying"), tool("r", "Read"), text("Now I'll test"), tool("t", "Bash")],
      "summary",
    );
    expect(fold.items).toHaveLength(2);
    expect(rest.map(({ label }) => label)).toEqual(["Ran 1 command"]);
  });

  it("never folds what runs, asks or just failed", () => {
    const items = [
      tool("r", "Read"),
      tool("q", "AskUserQuestion"),
      tool("t", "Bash", { status: "running" }),
      tool("f", "Bash", { status: "failed" }),
    ];
    expect(labels(items)).toEqual([["0/work", "Read 1 file"]]);
  });

  it("counts a failure Claude went on from", () => {
    expect(labels([tool("f", "Bash", { status: "failed" }), edit("e", "a.ts"), text("Done")])).toEqual([
      ["0/work", "Changed 1 file, ran 1 command · 1 step failed"],
    ]);
  });

  it("has no line for thinking alone", () => {
    expect(labels([{ kind: "thinking", id: "x", text: "Hm", live: false } as TurnItem, text("Hi")])).toEqual([
      ["0/work", ""],
    ]);
  });
});

describe("a run of steps on Normal", () => {
  const folds = (items: TurnItem[]) => foldsOf(items, "normal").map(({ id, label }) => [id, label]);
  const plan = (id: string, more: Partial<ToolCall> = {}) => tool(id, "mcp__ccd_turn__update_plan", more);
  const failed = { status: "failed" } as const;

  it("sums up what was done between two texts", () => {
    const items = [tool("a", "Bash"), edit("b", "x.ts"), text("Now the tests"), tool("c", "Bash"), tool("d", "Bash")];
    expect(folds(items)).toEqual([
      ["a/steps", "Changed 1 file, ran 1 command"],
      ["c/steps", "Ran 2 commands"],
    ]);
  });

  it("leaves a step on its own as it is", () => {
    expect(folds([plan("p"), tool("a", "Bash"), text("So"), plan("q")])).toEqual([]);
  });

  it("neither counts nor stops at steps that only keep order", () => {
    const items = [tool("a", "Bash"), plan("p"), tool("b", "Bash", failed), plan("q"), tool("c", "Bash")];
    expect(folds(items)).toEqual([["a/steps", "Ran 3 commands · 1 step failed"]]);
  });

  it("counts one that failed", () => {
    expect(folds([plan("p", failed), tool("a", "Bash")])).toEqual([
      ["p/steps", "Ran 1 command, took 1 other step · 1 step failed"],
    ]);
  });

  it("keeps a failure nothing came after, what runs, asks or shows pictures", () => {
    const items = [
      tool("a", "Read"),
      tool("p", "Read", { pictures: [{} as never] }),
      tool("b", "Read"),
      tool("q", "AskUserQuestion"),
      tool("c", "Bash", failed),
    ];
    expect(folds(items)).toEqual([]);
    expect(folds([tool("a", "Read"), tool("b", "Bash", { status: "running" })])).toEqual([]);
  });

  it("takes thinking between two steps along, but not after the last", () => {
    const thinking = (id: string) => ({ kind: "thinking", id, live: false, text: "" }) as unknown as TurnItem;
    const [fold] = foldsOf([tool("a", "Read"), thinking("x"), tool("b", "Read"), thinking("y")], "normal");
    expect(fold.items).toHaveLength(3);
  });
});

describe("how much to show", () => {
  it("folds nothing when everything shows", () => {
    expect(foldsOf([tool("a", "Read"), tool("b", "Read")], "everything")).toEqual([]);
    expect(foldsOf([tool("a", "Read"), tool("b", "Read")], "normal").map(({ id }) => id)).toEqual(["a/steps"]);
  });

  it("goes round the three", () => {
    expect(nextDetail("summary")).toBe("normal");
    expect(nextDetail("everything")).toBe("summary");
    expect(parseDetail("loud")).toBeNull();
  });

  it("counts a file changed twice once", () => {
    expect(workLabel([edit("a", "x.ts"), edit("b", "x.ts")])).toBe("Changed 1 file");
  });
});
