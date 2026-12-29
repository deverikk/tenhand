import { describe, expect, it } from "vitest";
import { denialMessage } from "../../../sidecar/src/denial.ts";
import type { ToolCall } from "./ToolCard";
import {
  cardLabel,
  cardSummary,
  clockOf,
  commandRun,
  firstChange,
  opensItself,
  patchHunks,
  readPlace,
  rowLabel,
  tookText,
  toolChange,
  toolFact,
  toolFields,
} from "./toolFacts";

const tool = (name: string, input: Record<string, unknown>, more: Partial<ToolCall> = {}): ToolCall => ({
  kind: "tool",
  id: "t",
  name,
  summary: "",
  status: "done",
  input,
  ...more,
});

const factText = (step: ToolCall) => toolFact(step)?.text;

describe("cardLabel", () => {
  it("names each kind of step", () => {
    expect(["Bash", "PowerShell", "Grep", "WebFetch", "Edit"].map(cardLabel)).toEqual([
      "Run",
      "Run",
      "Search",
      "Read page",
      "Edit",
    ]);
    expect(cardLabel("mcp__linear__create_issue")).toBe("linear · create issue");
    expect(cardLabel("mcp__tenhand__preview_screenshot")).toBe("Preview screenshot");
  });
});

describe("commands", () => {
  const failed = tool("Bash", { command: "npm run build" }, { status: "failed", output: "Exit code 2\nerror TS1" });

  it("reads the exit code apart from the output", () => {
    expect(commandRun(failed)).toMatchObject({ command: "npm run build", exitCode: 2, output: "error TS1" });
    expect(toolFact(failed)).toEqual({ text: "Exit code 2", bad: true });
  });

  it("doesn't take a line a program printed for its exit code", () => {
    expect(commandRun(tool("Bash", {}, { output: "Exit code 2\nfine" })).exitCode).toBeNull();
  });

  it("says how long it took only when that is known", () => {
    expect(factText(tool("Bash", {}, { ms: 2130 }))).toBe("2.1 s");
    expect(toolFact(tool("Bash", {}))).toBeNull();
    expect(factText(tool("Bash", { run_in_background: true }, { ms: 20 }))).toBe("In the background");
  });

  it("names the other states", () => {
    const denied = denialMessage("Bash", "not now");
    expect(factText(tool("Bash", {}, { status: "failed", output: denied }))).toBe("Denied");
    expect(factText(tool("Bash", {}, { status: "stopped" }))).toBe("Stopped");
    expect(toolFact(tool("Bash", {}, { status: "running" }))).toBeNull();
  });

  it("opens by itself when it fails in view, not in a reopened session or when denied", () => {
    expect(opensItself({ ...failed, startedAt: 1 })).toBe(true);
    expect(opensItself(failed)).toBe(false);
    expect(opensItself({ ...failed, startedAt: 1, output: denialMessage("Bash", "") })).toBe(false);
    expect(opensItself(tool("Read", {}, { pictures: [{ type: "image/png", data: "" }] }))).toBe(true);
  });
});

describe("times", () => {
  it("reads as a clock while running and as a length after", () => {
    expect([14_900, 75_000].map(clockOf)).toEqual(["0:14", "1:15"]);
    expect([400, 9_960, 38_200, 59_700, 125_000].map(tookText)).toEqual([
      "0.4 s",
      "10 s",
      "38 s",
      "1 m 0 s",
      "2 m 5 s",
    ]);
  });
});

describe("reading a file", () => {
  it("knows which lines were read", () => {
    const step = tool("Read", { file_path: "a.ts", offset: 5, limit: 3 }, { output: "5\tone\n6\t9\tx\n7\tthree" });
    expect(readPlace(step)).toEqual({ from: 5, to: 7, part: true });
    expect(factText(step)).toBe("Lines 5 to 7");
    expect(readPlace(tool("Read", {}, { output: "     1→a\n     2→b" }))).toEqual({ from: 1, to: 2, part: false });
  });

  it("names pages and a missing file", () => {
    expect(factText(tool("Read", { pages: "3-5" }))).toBe("Pages 3 to 5");
    expect(factText(tool("Read", { pages: "3" }))).toBe("Page 3");
    const output = "<tool_use_error>File does not exist.</tool_use_error>";
    expect(toolFact(tool("Read", {}, { status: "failed", output }))).toEqual({ text: "Not found", bad: true });
  });
});

describe("edits", () => {
  const patch = [
    { oldStart: 41, newStart: 41, lines: [" a", "-b", "+c", "\\ No newline at end of file"] },
    { oldStart: 90, newStart: 90, lines: ["+d"] },
  ];

  it("shows the reported change with the file's own line numbers", () => {
    const step = tool("Edit", {}, { patch: { added: 2, removed: 1, created: false }, hunks: patchHunks(patch) });
    const change = toolChange(step)!;
    expect(change).toMatchObject({ added: 2, removed: 1, numbered: true });
    expect(firstChange(change)).toEqual({
      lines: [
        { kind: "context", text: "a", oldLine: 41, newLine: 41 },
        { kind: "remove", text: "b", oldLine: 42 },
        { kind: "add", text: "c", newLine: 42 },
      ],
      rest: "1 more change in this file",
    });
  });

  it("falls back to what was asked for in a reopened session", () => {
    const change = toolChange(tool("Edit", { file_path: "a", old_string: "x\ny", new_string: "x\nz" }))!;
    expect(change).toMatchObject({ added: 1, removed: 1, numbered: false });
  });

  it("shows a new file's first lines", () => {
    const content = Array.from({ length: 48 }, (_, i) => `line ${i}`).join("\n");
    const step = tool("Write", { content: `${content}\n` }, { output: "File created successfully at: a.ts" });
    expect(toolFact(step)).toEqual({ text: "", isNew: true, change: { added: 48, removed: 0 } });
    const { lines, rest } = firstChange(toolChange(step)!);
    expect(lines).toHaveLength(12);
    expect(rest).toBe("36 more lines");
  });

  it("claims no counts for a rewritten file whose old text is gone", () => {
    const step = tool("Write", { content: "a" }, { output: "The file a.ts has been updated successfully." });
    expect(toolFact(step)).toEqual({ text: "", isNew: false, change: undefined });
  });
});

describe("other tools", () => {
  it("lists names and values, leaving out empty ones", () => {
    expect(toolFields({ teamId: "Billing", due_date: null, urgent: true, count: 0, labels: ["a"] })).toEqual([
      { name: "Team id", value: "Billing", json: false },
      { name: "Urgent", value: "Yes", json: false },
      { name: "Count", value: "0", json: false },
      { name: "Labels", value: '[\n  "a"\n]', json: true },
    ]);
  });

  it("sums up a search and a page", () => {
    expect(cardSummary(tool("Glob", { pattern: "*.ts" }, { summary: "*.ts in src" }))).toEqual({
      text: "*.ts",
      rest: " in src",
      style: "code",
    });
    expect(cardSummary(tool("WebFetch", {}, { summary: "https://www.tax.example/a?b" })).text).toBe("tax.example");
  });
});

describe("the label of a step that reads as text", () => {
  it("says what was done, and nothing before Claude's own description", () => {
    expect(rowLabel(tool("Edit", {}))).toBe("Edited");
    expect(rowLabel({ ...tool("Edit", {}), status: "running" })).toBe("Edit");
    expect(rowLabel(tool("Bash", { command: "npm test" }))).toBe("Ran");
    expect(rowLabel(tool("Bash", { command: "npm test", description: "Run the tests" }))).toBe("");
  });
});
