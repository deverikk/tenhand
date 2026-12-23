import { describe, expect, it } from "vitest";
import { lookingLabel, lookingRuns, onlyLooks } from "./looking";
import type { TurnItem } from "./messages";
import type { ToolCall } from "./ToolCard";

const tool = (
  id: string,
  name: string,
  input: Record<string, unknown> = {},
  more: Partial<ToolCall> = {},
): ToolCall => ({
  kind: "tool",
  id,
  name,
  summary: "",
  status: "done",
  input,
  ...more,
});
const read = (id: string, more?: Partial<ToolCall>) => tool(id, "Read", { file_path: `${id}.ts` }, more);
const text = (value: string): TurnItem => ({ kind: "text", text: value });
const ids = (items: TurnItem[]) =>
  [...lookingRuns(items)].map(([first, run]) => [first, run.map((item) => ("id" in item ? item.id : item.kind))]);

describe("commands that only look", () => {
  it.each([
    "git log --oneline -5",
    "cd src && ls -la | grep tax",
    "sed -n 1,20p a.ts; wc -l a.ts",
    "git -C app status",
    "grep -rn 'a > b' src 2>/dev/null",
    "Get-Content a.ts | Select-String tax",
  ])("%s", (command) => expect(onlyLooks(command)).toBe(true));

  it.each([
    "npm test",
    "git commit -m x",
    "git branch new",
    "echo hi > a.txt",
    "ls && rm a.txt",
    "find . -name '*.tmp' -delete",
    "find . -exec rm {} +",
    "cat $(rm a)",
    'echo "$(rm a)"',
    "sed -i s/a/b/ a.ts",
    "sort -o a.txt a.txt",
    "",
  ])("not %s", (command) => expect(onlyLooks(command)).toBe(false));
});

describe("runs of steps that look around", () => {
  it("folds two or more in a row", () => {
    expect(ids([read("a"), read("b"), text("Found it."), read("c")])).toEqual([["a", ["a", "b"]]]);
  });

  it("leaves out edits, failures, pictures and steps still running", () => {
    const items = [
      read("a"),
      tool("e", "Edit"),
      read("b", { status: "failed" }),
      read("c", { status: "running" }),
      read("d", { pictures: [{} as never] }),
      tool("t", "Bash", { command: "npm test" }),
    ];
    expect(ids(items)).toEqual([]);
  });

  it("takes thinking between two steps along, but not after the last", () => {
    const thinking = (id: string, live = false) => ({ kind: "thinking", id, live, text: "" }) as unknown as TurnItem;
    expect(ids([read("a"), thinking("t1"), read("b"), thinking("t2")])).toEqual([["a", ["a", "t1", "b"]]]);
    expect(ids([read("a"), thinking("t1", true), read("b")])).toEqual([]);
  });
});

describe("the line for a run", () => {
  it("counts in words, each file once", () => {
    const items = [
      read("a"),
      read("b"),
      { ...read("a"), id: "a2" },
      tool("s", "Grep"),
      tool("g", "Glob"),
      tool("r", "Bash", { command: "ls" }),
    ];
    expect(lookingLabel(items)).toBe("Read 2 files, searched twice, ran 1 command");
    expect(lookingLabel([tool("s", "Grep"), tool("w", "WebFetch")])).toBe("Searched once, read 1 web page");
  });
});
