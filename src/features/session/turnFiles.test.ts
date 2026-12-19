import { describe, expect, it } from "vitest";
import { matchFocus } from "./diffFocus";
import { applyMessage, newTurn, type Turn } from "./messages";
import type { SDKMessage } from "./protocol";
import type { ToolCall } from "./ToolCard";
import { changeBar, filesGroups, filesLayout, hiddenPreview, rowLabel, turnFiles, type TurnFile } from "./turnFiles";

const CWD = "C:\\repo";

const tool = (name: string, input: Record<string, unknown>, more: Partial<ToolCall> = {}): ToolCall => ({
  kind: "tool",
  id: crypto.randomUUID(),
  name,
  summary: "",
  status: "done",
  input,
  ...more,
});

const turnWith = (items: ToolCall[], status: Turn["status"] = "done"): Turn => ({ ...newTurn("go"), items, status });

const file = (path: string, added = 1, removed = 0): TurnFile => ({
  path,
  oldPath: null,
  status: "M",
  added,
  removed,
  similarity: null,
  writing: false,
});

describe("turnFiles", () => {
  it("counts an edit's lines and shows the path relative to the session folder", () => {
    const edit = tool("Edit", {
      file_path: "C:\\repo\\src\\a.ts",
      old_string: "one\ntwo\n",
      new_string: "one\n2\nthree\n",
    });
    const { files, added, removed } = turnFiles(turnWith([edit]), CWD);
    expect(files).toEqual([expect.objectContaining({ path: "src/a.ts", status: "M", added: 2, removed: 1 })]);
    expect([added, removed]).toEqual([2, 1]);
  });

  it("adds up several edits to one file and sorts the biggest first", () => {
    const items = [
      tool("Edit", { file_path: "C:\\repo\\small.ts", old_string: "a", new_string: "b" }),
      tool("MultiEdit", {
        file_path: "C:\\repo\\big.ts",
        edits: [
          { old_string: "a", new_string: "b\nc" },
          { old_string: "d", new_string: "e" },
        ],
      }),
      tool("Edit", { file_path: "C:\\repo\\big.ts", old_string: "x", new_string: "y" }),
    ];
    expect(turnFiles(turnWith(items), CWD).files.map((f) => [f.path, f.added, f.removed])).toEqual([
      ["big.ts", 4, 3],
      ["small.ts", 1, 1],
    ]);
  });

  it("keeps arrival order while the turn runs and marks the file being written", () => {
    const items = [
      tool("Edit", { file_path: "C:\\repo\\a.ts", old_string: "a", new_string: "b" }),
      tool("Write", { file_path: "C:\\repo\\b.ts", content: "1\n2\n3\n" }, { status: "running" }),
    ];
    const { files } = turnFiles(turnWith(items, "running"), CWD);
    expect(files.map((f) => [f.path, f.writing])).toEqual([
      ["a.ts", false],
      ["b.ts", true],
    ]);
  });

  it("tells a created file from a rewritten one, whose removed lines a saved transcript can't know", () => {
    const created = tool(
      "Write",
      { file_path: "C:\\repo\\new.ts", content: "1\n2\n" },
      { output: "File created successfully at: C:\\repo\\new.ts" },
    );
    const rewritten = tool(
      "Write",
      { file_path: "C:\\repo\\old.ts", content: "1\n" },
      { output: "The file was updated" },
    );
    const files = turnFiles(turnWith([created, rewritten]), CWD).files;
    expect(files.find((f) => f.path === "new.ts")).toMatchObject({ status: "A", added: 2, removed: 0 });
    expect(files.find((f) => f.path === "old.ts")).toMatchObject({ status: "M", added: null, removed: null });
  });

  it("prefers the patch Claude Code reported and leaves out failed edits and other tools", () => {
    const items = [
      tool("Write", { file_path: "C:\\repo\\a.ts", content: "x" }, { patch: { added: 7, removed: 3, created: false } }),
      tool("Edit", { file_path: "C:\\repo\\b.ts", old_string: "a", new_string: "b" }, { status: "failed" }),
      tool("Read", { file_path: "C:\\repo\\c.ts" }),
    ];
    expect(turnFiles(turnWith(items), CWD).files.map((f) => [f.path, f.added, f.removed])).toEqual([["a.ts", 7, 3]]);
  });

  it("reads the patch off a live tool result", () => {
    const turn = newTurn("go");
    turn.items.push(
      tool("Edit", { file_path: "C:\\repo\\a.ts", old_string: "a", new_string: "b" }, { status: "running" }),
    );
    const id = (turn.items[0] as ToolCall).id;
    const message = {
      type: "user",
      parent_tool_use_id: null,
      message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] },
      tool_use_result: { structuredPatch: [{ lines: [" keep", "-a", "+b", "+c"] }] },
    } as unknown as SDKMessage;
    applyMessage(turn, message, CWD);
    expect((turn.items[0] as ToolCall).patch).toEqual({ added: 2, removed: 1, created: false });
  });
});

describe("files card layout", () => {
  it("shows up to five rows, past that four and the rest behind more", () => {
    const five = ["a", "b", "c", "d", "e"].map((p) => file(p));
    expect(filesLayout(five, false)).toEqual({ rows: five, hidden: [] });
    const six = [...five, file("f")];
    expect(filesLayout(six, false).rows).toHaveLength(4);
    expect(filesLayout(six, false).hidden.map((f) => f.path)).toEqual(["e", "f"]);
    expect(filesLayout(six, true).hidden).toEqual([]);
  });

  it("groups past twelve files, biggest folder first, generated files apart", () => {
    expect(filesGroups(Array.from({ length: 12 }, (_, i) => file(`f${i}`)))).toBeNull();
    const files = [
      ...Array.from({ length: 10 }, (_, i) => file(`small/f${i}.ts`)),
      file("big/x.ts", 500),
      file("big/y.ts", 10),
      file("package-lock.json", 900),
    ];
    const groups = filesGroups(files)!;
    expect(groups.groups.map((g) => g.folder)).toEqual(["big", "small"]);
    expect(groups.generated.map((f) => f.path)).toEqual(["package-lock.json"]);
  });

  it("scales the bar to the biggest file and splits it by added and removed", () => {
    expect(changeBar(80, 20, 100)).toEqual(["a", "a", "a", "a", "d"]);
    expect(changeBar(1, 0, 100)).toEqual(["a", "", "", "", ""]);
    expect(changeBar(null, null, 100)).toEqual(["", "", "", "", ""]);
  });

  it("names rows for screen readers and previews hidden names", () => {
    expect(rowLabel(file("src-tauri/src/preview.rs", 612, 201))).toBe(
      "preview.rs in src-tauri/src, 612 added, 201 removed",
    );
    expect(hiddenPreview(["a/x.ts", "y.css", "z.tsx", "w.ts"].map((p) => file(p)))).toBe("x.ts, y.css, z.tsx…");
  });

  it("finds a chat path in the diff's list even when the session sits below the repository root", () => {
    const listed = [file("app/src/a.ts"), file("src/a.ts")];
    expect(matchFocus(listed, "src/a.ts")?.path).toBe("src/a.ts");
    expect(matchFocus([file("app/src/a.ts")], "src/a.ts")?.path).toBe("app/src/a.ts");
  });
});
