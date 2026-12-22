import { describe, expect, it } from "vitest";
import type { PermissionRequest, SDKMessage } from "../session/protocol";
import { failedToast, finishedToast, newRun, permissionToast, toastPlace, track } from "./toasts";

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
      urgent: false,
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
      urgent: false,
    });
  });

  it("still says something when there is nothing to report", () => {
    expect(finishedToast({ title: "Quiet", folder: null }, newRun()).body).toBe("Claude is done.");
  });
});

const request = (toolName: string, input: Record<string, unknown>, extra: Partial<PermissionRequest> = {}) =>
  ({ sessionId: "s1", requestId: "r1", toolName, input, ...extra }) as PermissionRequest;

describe("failedToast", () => {
  it("shows the first line of the error", () => {
    expect(failedToast(project, "Claude Code exited with code 1\n  at spawn")).toEqual({
      title: "Invoice export failed",
      body: "client-portal · Claude Code exited with code 1",
      urgent: true,
    });
  });

  it("still says something without an error or a folder", () => {
    expect(failedToast({ title: null, folder: null }).body).toBe("The run stopped with an error.");
  });
});

describe("permissionToast", () => {
  it("shows the command it wants to run", () => {
    expect(permissionToast(project, request("Bash", { command: "npm install\nnpm test" }))).toEqual({
      title: "Invoice export needs your OK",
      body: "client-portal · Run npm install",
      urgent: true,
      approvable: false,
    });
  });

  it("lets you approve only a command shown in full", () => {
    expect(permissionToast(project, request("Bash", { command: "  npm test  " })).approvable).toBe(true);
    expect(permissionToast(project, request("Bash", { command: "npm ci\nnpm test" })).approvable).toBe(false);
    expect(permissionToast(project, request("Bash", { command: `echo ${"x".repeat(200)}` })).approvable).toBe(false);
    const edit = request("Edit", { file_path: "C:\\work\\client-portal\\a.ts" });
    expect(permissionToast(project, edit).approvable).toBe(false);
  });

  it("asks Claude's question, with nothing to approve", () => {
    const input = { questions: [{ question: "How should people sign in?", header: "Sign-in", options: [] }] };
    expect(permissionToast(project, request("AskUserQuestion", input))).toEqual({
      title: "Claude has a question",
      body: "Invoice export · How should people sign in?",
      urgent: true,
      approvable: false,
    });
  });

  it("names the file relative to the project", () => {
    const edit = request("Edit", { file_path: "C:\\work\\client-portal\\src\\a.ts" });
    expect(permissionToast(project, edit).body).toBe("client-portal · Claude wants to edit src\\a.ts");
  });

  it("uses Claude Code's own wording for other tools", () => {
    const fetch = request("WebFetch", { url: "https://example.com" }, { title: "Claude wants to fetch example.com" });
    expect(permissionToast({ title: null, folder: null }, fetch)).toEqual({
      title: "Untitled session needs your OK",
      body: "Claude wants to fetch example.com",
      urgent: true,
      approvable: false,
    });
  });
});

describe("toastPlace", () => {
  it("sends a Windows toast while Tenhand is behind another app", () => {
    expect(toastPlace("a", false, "a")).toBe("windows");
    expect(toastPlace("a", false, null)).toBe("windows");
  });

  it("stays quiet when that session is already on screen", () => {
    expect(toastPlace("a", true, "a")).toBe("none");
  });

  it("shows an in-app toast for another session or a project home", () => {
    expect(toastPlace("a", true, "b")).toBe("app");
    expect(toastPlace("a", true, null)).toBe("app");
  });
});

describe("notice targets", async () => {
  const { commandTarget, decodeCommand } = await import("./notice");

  it("round-trips a command and ignores anything else", () => {
    const target = commandTarget({ command: "board.approvePlan", args: { sessionId: "s1" } });
    expect(decodeCommand(target)).toEqual({ command: "board.approvePlan", args: { sessionId: "s1" } });
    expect(decodeCommand(JSON.stringify({ repo: "a/b", number: 1 }))).toBeNull();
    expect(decodeCommand("not json")).toBeNull();
  });
});
