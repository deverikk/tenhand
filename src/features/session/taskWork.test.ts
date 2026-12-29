import { describe, expect, it } from "vitest";
import type { Task } from "./taskList";
import { activityOf, workOf } from "./taskWork";
import type { ToolCall } from "./ToolCard";

const step = (name: string, status: ToolCall["status"], summary: string, input = {}): ToolCall => ({
  kind: "tool",
  id: summary,
  name,
  summary,
  status,
  input,
});
const task = (...work: ToolCall[]): Task => ({ id: "1", text: "a", doing: "a", status: "doing", isNew: false, work });
const edit = (status: ToolCall["status"]) =>
  step("Edit", status, "src/tax.ts", { file_path: "C:/app/src/tax.ts", old_string: "a", new_string: "b\nc" });

describe("activityOf", () => {
  it("says what runs, then what it did", () => {
    expect(activityOf(task(edit("running")))).toEqual({ label: "Edit", text: "src/tax.ts", code: true });
    expect(activityOf(task(edit("done")))).toMatchObject({ label: "Edited" });
    expect(activityOf(task())).toBeNull();
  });
});

describe("workOf", () => {
  it("sums up the steps and the files they changed", () => {
    const { label, files } = workOf(task(edit("done"), step("Bash", "done", "npm test")), "C:/app");
    expect(label).toBe("Changed 1 file, ran 1 command");
    expect(files).toMatchObject([{ path: "src/tax.ts", added: 2, removed: 1 }]);
  });
});
