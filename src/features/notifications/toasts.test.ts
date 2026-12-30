import { describe, expect, it } from "vitest";
import type { PermissionRequest, SDKMessage } from "../session/protocol";
import {
  failedToast,
  finishedToast,
  groupReminder,
  newRun,
  permissionToast,
  reminderToast,
  replyInput,
  toastPlace,
  toldByClaude,
  toldToast,
  track,
} from "./toasts";

const toolUse = (name: string, input: Record<string, unknown>) =>
  ({
    type: "assistant",
    message: { content: [{ type: "tool_use", id: "t", name, input }] },
  }) as unknown as SDKMessage;

const result = (text: string) => ({ type: "result", subtype: "success", result: text }) as unknown as SDKMessage;

const project = { title: "Invoice export", folder: "C:\\work\\client-portal" };

describe("toldByClaude", () => {
  it("shows what Claude asked to tell, and nothing for its other steps", () => {
    const [said] = toldByClaude(toolUse("PushNotification", { message: " The import\nfinished " }));
    expect(toldToast(project, said)).toEqual({
      title: "The import finished",
      body: "client-portal · Invoice export",
      urgent: false,
    });
    expect(toldByClaude(toolUse("Bash", { message: "no" }))).toEqual([]);
    expect(toldByClaude(toolUse("PushNotification", { message: " " }))).toEqual([]);
    expect(toldByClaude(result("done"))).toEqual([]);
  });
});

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

  const testRun = (id: string, is_error: boolean) => [
    {
      type: "assistant",
      message: { content: [{ type: "tool_use", id, name: "Bash", input: { command: "npm test" } }] },
    },
    { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, is_error }] } },
  ];

  it("says how the last tests went, unless files changed after them", () => {
    const run = newRun();
    const edit = toolUse("Edit", { file_path: "C:\\work\\a.ts" });
    track(run, edit);
    for (const message of testRun("t1", true)) track(run, message as unknown as SDKMessage);
    expect(finishedToast(project, run).body).toBe("client-portal · 1 file changed · tests failed");
    for (const message of testRun("t2", false)) track(run, message as unknown as SDKMessage);
    expect(finishedToast(project, run).body).toBe("client-portal · 1 file changed · tests pass");
    track(run, edit);
    expect(finishedToast(project, run).body).toBe("client-portal · 1 file changed");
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
      reply: { options: [] },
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

describe("answering a question", () => {
  const question = (labels: string[], extra: object = {}) => ({
    question: "Which folder?",
    header: "Folder",
    options: labels.map((label) => ({ label, description: "" })),
    ...extra,
  });
  const ask = (...questions: object[]) => request("AskUserQuestion", { questions });

  it("offers short options as buttons, and names long ones", () => {
    expect(permissionToast(project, ask(question(["src (Recommended)", "tests"]))).reply).toEqual({
      options: ["src", "tests"],
    });
    const long = permissionToast(project, ask(question(["The folder next to the sources", "tests"])));
    expect(long.reply).toEqual({ options: [] });
    expect(long.body).toContain("Which folder? (The folder next to the sources / tests)");
    expect(permissionToast(project, ask(question(["a", "b"]), question(["c", "d"]))).reply).toBeUndefined();
  });

  it("sends the picked option or the typed reply", () => {
    const asking = ask(question(["src (Recommended)", "tests"]));
    expect(replyInput(asking, 0, "")?.answers).toEqual({ "Which folder?": "src (Recommended)" });
    expect(replyInput(asking, null, " docs ")?.answers).toEqual({ "Which folder?": "docs" });
    expect(replyInput(asking, null, " ")).toBeNull();
    expect(replyInput(asking, 5, "")).toBeNull();
  });
});

describe("reminders", () => {
  it("say how long it waits and what for", () => {
    expect(reminderToast(project, request("Bash", { command: "npm test" }), "10 min")).toMatchObject({
      title: "Still waiting · 10 min",
      body: "Invoice export\nRun npm test",
      approvable: true,
    });
  });

  it("name three sessions and count the rest", () => {
    const waiting = ["a", "b", "c", "d", "e"].map((title) => ({ session: { title, folder: null }, waited: "5 min" }));
    expect(groupReminder(waiting)).toMatchObject({
      title: "5 sessions are waiting",
      body: "a · 5 min\nb · 5 min\nc · 5 min\nand 2 more",
    });
  });
});
