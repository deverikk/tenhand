import { describe, expect, it } from "vitest";
import {
  MESSAGE_SESSION,
  newSessions,
  READ_TERMINAL,
  SHOW_ARTIFACT,
  START_SESSIONS,
  shownArtifact,
  toolLabel,
  toolSummary,
} from "./tools";

const cwd = "C:\\work\\app";

describe("toolLabel", () => {
  it("shortens MCP tool names", () => {
    expect(toolLabel("mcp__github__create_issue")).toBe("github create_issue");
    expect(toolLabel("Read")).toBe("Read");
    expect(toolLabel(SHOW_ARTIFACT)).toBe("Show artifact");
  });
});

describe("toolSummary", () => {
  it("shows file paths relative to the working folder", () => {
    expect(toolSummary("Read", { file_path: "C:\\work\\app\\src\\main.ts" }, cwd)).toBe("src\\main.ts");
    expect(toolSummary("Edit", { file_path: "D:\\other\\x.ts" }, cwd)).toBe("D:\\other\\x.ts");
    expect(toolSummary("NotebookEdit", { notebook_path: "C:\\work\\app\\a.ipynb" }, cwd)).toBe("a.ipynb");
  });

  it("shows the search pattern and where it ran", () => {
    expect(toolSummary("Grep", { pattern: "TODO" }, cwd)).toBe("TODO");
    expect(toolSummary("Glob", { pattern: "*.ts", path: "C:\\work\\app\\src" }, cwd)).toBe("*.ts in src");
  });

  it("prefers a Bash description over the first command line", () => {
    expect(toolSummary("Bash", { command: "npm test", description: "Run tests" }, cwd)).toBe("Run tests");
    expect(toolSummary("Bash", { command: "npm ci\nnpm test" }, cwd)).toBe("npm ci");
  });

  it("covers web, agent and todo tools", () => {
    expect(toolSummary("WebFetch", { url: "https://example.com" }, cwd)).toBe("https://example.com");
    expect(toolSummary("WebSearch", { query: "solid js" }, cwd)).toBe("solid js");
    expect(toolSummary("Agent", { description: "Find usages" }, cwd)).toBe("Find usages");
    expect(toolSummary("TodoWrite", { todos: [{}, {}] }, cwd)).toBe("2 items");
  });

  it("falls back to the first string input for unknown tools", () => {
    expect(toolSummary("mcp__x__y", { count: 3, name: "first", other: "second" }, cwd)).toBe("first");
    expect(toolSummary("mcp__x__y", { count: 3 }, cwd)).toBe("");
  });

  it("is empty without input", () => {
    expect(toolSummary("Read", undefined, cwd)).toBe("");
  });
});

describe("shownArtifact", () => {
  it("prefers the name the tool reports", () => {
    expect(shownArtifact({ name: "notes" }, "Showing notes.md in the Artifacts pane.")).toBe("notes.md");
    expect(shownArtifact({ path: "docs\\flow.svg" })).toBe("flow.svg");
    expect(toolSummary(SHOW_ARTIFACT, { name: "report.html", content: "<p>" }, "C:/p")).toBe("report.html");
  });
});

describe("saved commands", () => {
  it("names the command, or shows the line that was typed in", () => {
    expect(toolLabel("mcp__tenhand__command_start")).toBe("Start");
    expect(toolSummary("mcp__tenhand__command_start", { port: 5176, name: "Web app" }, cwd)).toBe("“Web app”");
    expect(toolSummary("mcp__tenhand__terminal_suggest", { name: "Sign in", command: "npm login" }, cwd)).toBe(
      "npm login",
    );
  });
});

describe("reading a terminal", () => {
  it("names the terminal", () => {
    const input = { reason: "To see the error", terminal: "App" };
    expect(toolSummary(READ_TERMINAL, input, "C:/code")).toBe("App");
  });
});

describe("the preview's steps", () => {
  const preview = (action: string, input: Record<string, unknown>) =>
    toolSummary(`mcp__tenhand__preview_${action}`, input, cwd);

  it("say what they did in plain words", () => {
    expect(preview("wait", { text: "Orders" })).toBe("for “Orders”");
    expect(preview("wait", { selector: ".busy", gone: true })).toBe("until it is gone: .busy");
    expect(preview("zoom", { x: 0, y: 0, width: 10, height: 10 })).toBe("on a part of the page");
    expect(preview("size", { size: "phone" })).toBe("to a phone");
    expect(preview("click", { text: "Save", count: 2 })).toBe("twice on Save");
    expect(preview("scroll", { down: -200 })).toBe("up");
    expect(preview("drag", { from: { text: "Card" }, to: { selector: "#done" } })).toBe("Card onto #done");
  });
});

describe("other sessions", () => {
  it("says in one line what a step did", () => {
    const sessions = [
      { title: "Orders", prompt: "Move them" },
      { title: "Prices", prompt: "Move those" },
      { title: "x" },
    ];
    expect(toolLabel(START_SESSIONS)).toBe("Start sessions");
    expect(toolSummary(START_SESSIONS, { sessions }, cwd)).toBe("Orders, Prices");
    expect(newSessions({ sessions: "none" })).toEqual([]);
    expect(toolSummary(MESSAGE_SESSION, { session: "0b1c", text: "Hi\nthere" }, cwd)).toBe("Hi");
    expect(toolSummary("mcp__tenhand__session_read", { session: "0b1c" }, cwd)).toBe("");
    expect(toolSummary("mcp__tenhand__session_read", { search: "tax" }, cwd)).toBe("for “tax”");
  });
});
