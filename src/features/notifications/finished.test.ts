import { describe, expect, it } from "vitest";
import type { SDKMessage } from "../session/protocol";
import { finishedToast, newRun, track } from "./finished";

const toolUse = (name: string, input: Record<string, unknown>) =>
  ({
    type: "assistant",
    message: { content: [{ type: "tool_use", id: "t", name, input }] },
  }) as unknown as SDKMessage;

const result = (text: string) => ({ type: "result", subtype: "success", result: text }) as unknown as SDKMessage;

const project = { title: "Invoice export", folder: "C:\\work\\client-portal" };

describe("finishedToast", () => {
  it("counts each changed file once, whatever the slashes or case", () => {
    const run = newRun();
    track(run, toolUse("Edit", { file_path: "C:\\work\\client-portal\\a.ts" }));
    track(run, toolUse("Write", { file_path: "c:/work/client-portal/A.ts" }));
    track(run, toolUse("NotebookEdit", { notebook_path: "C:\\work\\client-portal\\b.ipynb" }));
    track(run, toolUse("Read", { file_path: "C:\\work\\client-portal\\c.ts" }));
    expect(finishedToast(project, run)).toEqual({
      title: "Invoice export finished",
      body: "client-portal · 2 files changed",
    });
  });

  it("falls back to the first line of the reply when no file changed", () => {
    const run = newRun();
    track(run, result("\nThe tests pass on main.\n\nDetails follow."));
    expect(finishedToast(project, run).body).toBe("client-portal · The tests pass on main.");
  });

  it("shortens a long reply", () => {
    const run = newRun();
    track(run, result("x".repeat(300)));
    expect(finishedToast(project, run).body).toHaveLength("client-portal · ".length + 120);
  });

  it("leaves out a session without a project folder", () => {
    const run = newRun();
    track(run, toolUse("Edit", { file_path: "C:\\scratch\\a.ts" }));
    expect(finishedToast({ title: null, folder: null }, run)).toEqual({
      title: "Untitled session finished",
      body: "1 file changed",
    });
  });

  it("still says something when there is nothing to report", () => {
    expect(finishedToast({ title: "Quiet", folder: null }, newRun()).body).toBe("Claude is done.");
  });
});
