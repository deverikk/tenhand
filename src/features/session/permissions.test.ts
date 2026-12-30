import { describe, expect, it } from "vitest";
import {
  alwaysAllowLabels,
  permissionKind,
  permissionNote,
  permissionPreview,
  permissionTitle,
  planText,
  startAsk,
} from "./permissions";
import type { PermissionRequest } from "./protocol";
import { MESSAGE_SESSION, START_SESSIONS } from "./tools";

const cwd = "C:\\work\\app";

const request = (toolName: string, input: Record<string, unknown>, extra: Partial<PermissionRequest> = {}) => ({
  sessionId: "s1",
  requestId: "t1",
  toolName,
  input,
  ...extra,
});

describe("permissionKind", () => {
  it("groups tools by what they touch", () => {
    expect(permissionKind("Bash")).toBe("command");
    expect(permissionKind("Edit")).toBe("file");
    expect(permissionKind("WebFetch")).toBe("web");
    expect(permissionKind("ExitPlanMode")).toBe("plan");
    expect(permissionKind("mcp__github__create_issue")).toBe("other");
  });
});

describe("permissionTitle", () => {
  it("prefers the title Claude Code wrote", () => {
    expect(permissionTitle(request("Bash", {}, { title: "Claude wants to run npm test" }), cwd)).toBe(
      "Claude wants to run npm test",
    );
  });

  it("names the file relative to the working folder", () => {
    expect(permissionTitle(request("Edit", { file_path: "C:\\work\\app\\src\\main.ts" }), cwd)).toBe(
      "Claude wants to edit src\\main.ts",
    );
    expect(permissionTitle(request("Write", { file_path: "D:\\other.txt" }), cwd)).toBe(
      "Claude wants to write D:\\other.txt",
    );
  });

  it("falls back to the tool's name", () => {
    expect(permissionTitle(request("mcp__github__create_issue", {}), cwd)).toBe(
      "Claude wants to use github create_issue",
    );
  });
});

describe("starting a saved command", () => {
  const start = (input: Record<string, unknown>) => startAsk(request("mcp__tenhand__command_start", input));

  it("shows the exact line, and what it was before", () => {
    const now = { command: "npm run dev", folder: "web" };
    expect(start({ name: "Web app", ...now })).toEqual({ now, was: null });
    const was = { command: "vite", folder: "" };
    expect(start({ name: "Web app", ...now, was })).toEqual({ now, was });
    expect(startAsk(request("Bash", now))).toBeNull();
  });

  it("shows characters that would hide something", () => {
    expect(start({ command: "npm run dev \u202evil", folder: "" })?.now.command).toBe("npm run dev \\u{202e}vil");
  });
});

describe("permissionNote", () => {
  it("skips a description that only repeats the title", () => {
    expect(
      permissionNote(request("Write", {}, { description: "a.txt" }), "Claude wants to write a.txt"),
    ).toBeUndefined();
    expect(permissionNote(request("Bash", {}, { description: "Run tests" }), "Claude wants to run a command")).toBe(
      "Run tests",
    );
    expect(permissionNote(request("Bash", {}, { decisionReason: "Outside the folder" }), "x")).toBe(
      "Outside the folder",
    );
  });
});

describe("permissionPreview", () => {
  it("shows a whole script and the step on a website, and only asks about the site itself", () => {
    const shown = (preview: PermissionRequest["preview"], input: Record<string, unknown>) =>
      permissionPreview(request("mcp__tenhand__preview_eval", input, { preview }));
    const script = "a();\nb();".repeat(200);
    expect(shown("script", { script })).toEqual({ text: script, language: "javascript" });
    expect(shown("act", { what: "Save" })).toEqual({ text: "Save" });
    expect(shown("site", { site: "https://shop.test" })).toBeNull();
  });

  it("shows the whole command, highlighted for its shell", () => {
    expect(permissionPreview(request("Bash", { command: "npm test\nnpm run build", description: "Test" }))).toEqual({
      text: "npm test\nnpm run build",
      language: "bash",
    });
    expect(permissionPreview(request("PowerShell", { command: "Get-ChildItem" }))?.language).toBe("powershell");
  });

  it("shows the URL, and nothing for files, which get a diff", () => {
    expect(permissionPreview(request("Write", { file_path: "C:\\work\\app\\a.txt", content: "x" }))).toBeNull();
    expect(permissionPreview(request("WebFetch", { url: "https://example.com", prompt: "?" }))).toEqual({
      text: "https://example.com",
    });
  });

  it("shows other tools' input as JSON", () => {
    expect(permissionPreview(request("mcp__x__y", { id: 1 }))).toEqual({
      text: '{\n  "id": 1\n}',
      language: "json",
    });
    expect(permissionPreview(request("mcp__x__y", {}))).toBeNull();
  });
});

describe("alwaysAllowLabels", () => {
  it("names each rule the way settings.local.json stores it", () => {
    expect(
      alwaysAllowLabels(
        [
          {
            type: "addRules",
            rules: [{ toolName: "Bash", ruleContent: "npm test:*" }, { toolName: "mcp__github__create_issue" }],
            behavior: "allow",
            destination: "localSettings",
          },
          { type: "addDirectories", directories: ["D:\\data"], destination: "localSettings" },
        ],
        cwd,
      ),
    ).toEqual(["Bash(npm test:*)", "mcp__github__create_issue", "access to D:\\data"]);
  });
});

describe("planText", () => {
  it("shows the plan Claude wants to start on, and nothing for other tools", () => {
    const plan = request("ExitPlanMode", { plan: "1. Add a test" });
    expect(planText(plan)).toBe("1. Add a test");
    expect(permissionPreview(plan)).toBeNull();
    expect(planText(request("Bash", { plan: "1. Add a test" }))).toBe("");
  });
});

describe("other sessions", () => {
  it("shows a message in full and leaves the new sessions to their own list", () => {
    expect(permissionPreview(request(MESSAGE_SESSION, { session: "Prices", text: "Hi\nthere" }))).toEqual({
      text: "Hi\nthere",
    });
    expect(permissionPreview(request(START_SESSIONS, { sessions: [] }))).toBeNull();
    expect(permissionKind(START_SESSIONS)).toBe("sessions");
  });
});
