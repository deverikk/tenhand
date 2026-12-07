import { describe, expect, it } from "vitest";
import { applyEditorText, editorText, inputEditor } from "./inputEditor";

describe("inputEditor", () => {
  it("edits the one field that matters for common tools", () => {
    expect(inputEditor("Bash", { command: "ls", description: "List" })).toEqual({
      kind: "field",
      field: "command",
      label: "Command",
      required: true,
    });
    expect(inputEditor("Write", { file_path: "a", content: "x" })).toMatchObject({ field: "content" });
    expect(inputEditor("Edit", { file_path: "a", old_string: "a", new_string: "b" })).toMatchObject({
      field: "new_string",
    });
    expect(inputEditor("ExitPlanMode", { plan: "1. Add a test" })).toMatchObject({ field: "plan", label: "Plan" });
  });

  it("falls back to the whole input as JSON", () => {
    expect(inputEditor("MultiEdit", { edits: [] })).toMatchObject({ kind: "json" });
    expect(inputEditor("mcp__github__create_issue", { title: "x" })).toMatchObject({ kind: "json" });
    expect(inputEditor("Bash", {})).toMatchObject({ kind: "json" });
  });
});

describe("editorText and applyEditorText", () => {
  const input = { command: "npm test", description: "Run tests" };

  it("replaces only the edited field", () => {
    const editor = inputEditor("Bash", input);
    expect(editorText(editor, input)).toBe("npm test");
    expect(applyEditorText(editor, input, "npm test -- --run")).toEqual({
      input: { command: "npm test -- --run", description: "Run tests" },
    });
  });

  it("refuses an empty command but allows emptying a file edit", () => {
    expect(applyEditorText(inputEditor("Bash", input), input, "  ").error).toBe("Command can't be empty.");
    const edit = { file_path: "a", old_string: "x", new_string: "y" };
    expect(applyEditorText(inputEditor("Edit", edit), edit, "").input).toEqual({ ...edit, new_string: "" });
  });

  it("round-trips JSON and rejects anything but an object", () => {
    const json = inputEditor("mcp__x__y", {});
    const mcp = { title: "Bug", labels: ["a"] };
    expect(JSON.parse(editorText(json, mcp))).toEqual(mcp);
    expect(applyEditorText(json, mcp, '{"title":"Flaky"}')).toEqual({ input: { title: "Flaky" } });
    expect(applyEditorText(json, mcp, "[1]").error).toBe("The input must be a JSON object.");
    expect(applyEditorText(json, mcp, "{oops").error).toMatch(/^Not valid JSON/);
  });
});
