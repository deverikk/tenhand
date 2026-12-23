import { describe, expect, it } from "vitest";
import {
  forText,
  HOOK_STARTS,
  hookGroups,
  hookKey,
  hookName,
  hookPlaces,
  hookProblem,
  readEntry,
  setEvent,
  setField,
  startHook,
  textOf,
  tick,
  ticked,
  type HookEntry,
} from "./hooks";
import { COMMON, momentOf, momentTitle } from "./moments";

const entry = (about: Partial<HookEntry> = {}): HookEntry => ({
  file: "C:\\h\\settings.json",
  event: "PreToolUse",
  matcher: null,
  hook: { type: "command", command: "npm test" },
  ...about,
});

describe("hooks", () => {
  it("reads back what it wrote, and nothing else", () => {
    expect(readEntry(textOf(entry()))).toEqual(entry());
    expect(readEntry("{}")).toBeNull();
    expect(readEntry("no")).toBeNull();
  });

  it("names a hook after what it says or runs", () => {
    expect(hookName(entry())).toBe("npm test");
    expect(hookName(setField(entry(), "statusMessage", "Testing"))).toBe("Testing");
    expect(hookName(setField(entry(), "command", null))).toBe("New hook");
    expect(hookName(setField(entry(), "command", "x".repeat(60)))).toHaveLength(40);
  });

  it("ticks tools and shows patterns as they are", () => {
    expect(tick(null, "Edit|Write", true)).toBe("Edit|Write");
    expect(tick("Edit|Write|Bash", "Edit|Write", false)).toBe("Bash");
    expect(tick("Edit|Write", "Edit|Write", false)).toBeNull();
    expect(ticked("Edit", "tool")).toEqual(["Edit|Write"]);
    expect(ticked("*", "tool")).toEqual([]);
    expect(ticked("mcp__linear__.*", "tool")).toBeNull();
    expect(forText(entry({ matcher: "Edit|Write|Bash" }))).toBe("edits, commands");
    expect(forText(entry({ matcher: "mcp__.*" }))).toBe("mcp__.*");
  });

  it("forgets what it was for only when the new moment has other things to pick", () => {
    const edits = entry({ matcher: "Edit" });
    expect(setEvent(edits, "PostToolUse").matcher).toBe("Edit");
    expect(setEvent(edits, "Stop").matcher).toBeNull();
  });

  it("groups by moment in the order of a session", () => {
    const hooks = ["Stop", "Brand new", "SessionStart"].map((event) => {
      const one = entry({ event });
      return { key: hookKey(one), entry: one, origin: "yours" as const, private: false, plugin: null };
    });
    expect(hookGroups(hooks).map(({ title }) => title)).toEqual([
      "When a session starts",
      "When Claude finishes",
      "Brand new",
    ]);
    expect(momentTitle("PreToolUse")).toBe("Before a tool runs");
    for (const event of COMMON) expect(momentOf(event).label).not.toBe(event);
  });

  it("starts from examples that only need saving, kept private", () => {
    const [first] = hookPlaces("C:\\h", "C:\\p", "P");
    expect(first).toMatchObject({ file: "C:\\p\\.claude\\settings.local.json", private: true });
    expect(hookPlaces("C:\\h", "", "")).toHaveLength(1);
    for (const start of HOOK_STARTS) expect(hookProblem(startHook(first.file, start))).toBeNull();
    expect(hookProblem(startHook(first.file))).not.toBeNull();
  });
});
