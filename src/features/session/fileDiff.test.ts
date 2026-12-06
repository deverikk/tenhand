import { describe, expect, it } from "vitest";
import { fileDiff } from "./fileDiff";
import type { PermissionRequest } from "./protocol";

const request = (toolName: string, input: Record<string, unknown>, fileContent?: string | null): PermissionRequest => ({
  sessionId: "s1",
  requestId: "t1",
  toolName,
  input,
  fileContent,
});

const file = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join("\n") + "\n";

describe("fileDiff", () => {
  it("shows an edit in place, with line numbers and context", () => {
    const diff = fileDiff(request("Edit", { file_path: "a", old_string: "line 10\n", new_string: "line ten\n" }, file));
    expect(diff).toMatchObject({ added: 1, removed: 1, newFile: false, numbered: true });
    expect(diff?.hunks).toHaveLength(1);
    expect(diff?.hunks[0]).toContainEqual({ kind: "remove", text: "line 10", oldLine: 10 });
    expect(diff?.hunks[0]).toContainEqual({ kind: "add", text: "line ten", newLine: 10 });
    expect(diff?.hunks[0][0]).toEqual({ kind: "context", text: "line 7", oldLine: 7, newLine: 7 });
  });

  it("applies every edit of a multi-edit, and replace_all", () => {
    const diff = fileDiff(
      request(
        "MultiEdit",
        {
          file_path: "a",
          edits: [
            { old_string: "line 2\n", new_string: "" },
            { old_string: "line 1", new_string: "row 1", replace_all: true },
          ],
        },
        file,
      ),
    );
    expect(diff).toMatchObject({ added: 11, removed: 12, numbered: true });
  });

  it("falls back to the edited snippets when the file can't be matched", () => {
    const diff = fileDiff(request("Edit", { file_path: "a", old_string: "gone", new_string: "new" }, file));
    expect(diff).toMatchObject({ added: 1, removed: 1, numbered: false });
    expect(fileDiff(request("Edit", { file_path: "a", old_string: "a", new_string: "b" }))?.numbered).toBe(false);
  });

  it("shows a new file as all added", () => {
    const diff = fileDiff(request("Write", { file_path: "a", content: "one\ntwo\n" }, null));
    expect(diff).toMatchObject({ added: 2, removed: 0, newFile: true, numbered: true });
  });

  it("diffs an overwrite against the current file", () => {
    const diff = fileDiff(request("Write", { file_path: "a", content: file.replace("line 5", "five") }, file));
    expect(diff).toMatchObject({ added: 1, removed: 1, newFile: false });
  });

  it("has nothing to show for other tools", () => {
    expect(fileDiff(request("Bash", { command: "ls" }))).toBeNull();
    expect(fileDiff(request("Write", { file_path: "a" }))).toBeNull();
  });
});
