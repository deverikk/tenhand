import { describe, expect, it } from "vitest";
import { hookFiles, hookFor, itemAbout, itemName, needsPlugin, needsScript, type FoundItem } from "./importing";

const hook = (hook: Record<string, unknown>, matcher?: string): FoundItem => ({
  kind: "hook",
  name: "PostToolUse",
  place: null,
  setup: { event: "PostToolUse", matcher: matcher ?? null, hook },
  runs: true,
});
const text = (kind: FoundItem["kind"], name: string): FoundItem => ({
  kind,
  name,
  place: {},
  setup: null,
  runs: false,
});

describe("found items", () => {
  it("says what each one is", () => {
    expect([itemName(text("command", "commit")), itemAbout(text("command", "x"))]).toEqual([
      "/commit",
      "Command, text only",
    ]);
    const connector = { ...text("connector", "db"), setup: { command: "npx" } };
    expect(itemAbout(connector)).toBe("Connector, starts a program");
    expect(itemAbout({ ...connector, setup: { url: "https://x.dev" } })).toBe("Connector, on the web");
    expect(itemName(hook({ type: "command", command: "npx prettier" }))).toBe("npx prettier");
  });

  it("puts a hook in a settings file as it was", () => {
    const own = { type: "command", command: "a", timeout: 5 };
    expect(hookFor(hook(own, "Edit"), "C:\\s.json")).toEqual({
      file: "C:\\s.json",
      event: "PostToolUse",
      matcher: "Edit",
      hook: own,
    });
  });

  it("shows all of a hook, also what isn't its command", () => {
    const files = hookFiles(hook({ type: "command", command: "a", async: true }));
    expect(files.map(({ name, runs }) => [name, runs])).toEqual([
      ["What it runs", true],
      ["All of it", false],
    ]);
    expect(files[1].text).toContain('"async": true');
    expect(hookFiles(hook({ type: "mcp_tool", tool: "x" })).map(({ runs }) => runs)).toEqual([true]);
  });

  it("knows what doesn't come along", () => {
    expect(needsPlugin(hook({ command: "${CLAUDE_PLUGIN_ROOT}/a.sh" }))).toBe(true);
    expect(itemAbout(hook({ command: "${CLAUDE_PLUGIN_ROOT}/a.sh" }))).toBe("Hook, needs its plugin");
    expect(needsScript(hook({ command: '"$CLAUDE_PROJECT_DIR"/x.sh' }))).toBe(true);
    expect(needsScript(hook({ command: "sh .claude\\hooks\\x.sh" }))).toBe(true);
    expect(needsPlugin(hook({ command: "npx prettier" })) || needsScript(hook({ command: "npx prettier" }))).toBe(
      false,
    );
  });
});
