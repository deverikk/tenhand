import { describe, expect, it } from "vitest";
import { READ_TERMINAL, SHOW_ARTIFACT, shownArtifact, toolLabel, toolSummary } from "./tools";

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
