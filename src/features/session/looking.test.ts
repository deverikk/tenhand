import { describe, expect, it } from "vitest";
import { lookingLabel } from "./looking";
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
