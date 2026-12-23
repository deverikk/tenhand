import { describe, expect, it } from "vitest";
import { hookPlaces, HOOK_STARTS, startHook, type HookEntry } from "./hooks";
import { limitOf, matches, samples, testOf, verdict, type Tested } from "./hookTest";
import { MOMENTS } from "./moments";

const entry = (event: string, matcher: string | null = null, hook = {}): HookEntry => ({
  file: "C:\\h\\settings.json",
  event,
  matcher,
  hook: { type: "command", command: "x", ...hook },
});
const ended = (code: number, output: string[] = [], errors: string[] = []): Tested => ({
  end: { how: "exited", code },
  said: { output, errors },
  seconds: 0.94,
});
const says = (event: string, tested: Tested, hook = {}) => verdict(tested, entry(event, null, hook));

describe("trying a hook", () => {
  it("compares names the way Claude Code does", () => {
    expect(matches("Edit|Write", "Edit")).toBe(true);
    expect(matches("Edit, Write", "Write")).toBe(true);
    expect(matches("Edit", "NotebookEdit")).toBe(false);
    expect(matches("Edit.*", "NotebookEdit")).toBe(true);
    expect(matches("(", "Edit")).toBe(false);
    expect(matches(null, "Edit")).toBe(true);
  });

  it("offers events the hook would run on", () => {
    const labels = (matcher: string | null) => samples(entry("PreToolUse", matcher), "C:\\p").map(({ label }) => label);
    expect(labels("Edit|Write")).toEqual(["Edit to App.tsx", "New file notes.md"]);
    expect(labels("mcp__linear__.*")).toEqual(labels(null));
    for (const { event } of MOMENTS) {
      expect(samples(entry(event), "C:\\p")[0].input).toMatchObject({ hook_event_name: event, cwd: "C:\\p" });
    }
    const [after] = samples(entry("PostToolUse"), "C:\\p");
    expect(after.input).toHaveProperty("tool_response");
  });

  it("passes on what the hook sets", () => {
    const start = startHook(hookPlaces("C:\\h", "", "")[0].file, HOOK_STARTS[1]);
    expect(testOf(start, null, "", "{}")).toMatchObject({ shell: "powershell", seconds: 10, args: null, folder: null });
    expect(limitOf(entry("Stop"))).toBe(600);
    expect(limitOf(entry("UserPromptSubmit"))).toBe(30);
  });

  it("says in words what Claude would do", () => {
    expect(says("PostToolUse", ended(0))).toEqual({ tone: "good", text: "Worked in 0.9 s. Claude would carry on." });
    expect(says("PreToolUse", ended(2, [], ["No."])).text).toBe("Stops the tool. Claude is told why.");
    expect(says("PreToolUse", ended(2)).text).toContain("wrote no reason");
    expect(says("PostToolUse", ended(2, [], ["No."])).text).toContain("nothing is stopped");
    expect(says("Stop", ended(2, [], ["No."])).text).toContain("go on");
    expect(says("Notification", ended(2)).text).toContain("carries on");
    expect(says("PreToolUse", ended(1))).toEqual({
      tone: "bad",
      text: "Broke with code 1. Claude would carry on anyway.",
    });
    expect(says("PreToolUse", ended(1), { onFailure: "block" }).text).toContain("stops it");
    const late: Tested = { ...ended(0), end: { how: "timedOut" } };
    expect(says("PreToolUse", late, { timeout: 60 }).text).toBe(
      "Took over 60 s, so it was ended. Claude would carry on anyway.",
    );
  });

  it("reads an answer given as JSON", () => {
    const answer = (value: object) => ended(0, JSON.stringify(value, null, 2).split("\n"));
    const permission = (permissionDecision: string) => answer({ hookSpecificOutput: { permissionDecision } });
    expect(says("PreToolUse", permission("deny")).tone).toBe("stops");
    expect(says("PreToolUse", permission("allow")).text).toContain("without asking");
    expect(says("Stop", answer({ decision: "block", reason: "x" })).text).toContain("go on");
    expect(says("Stop", answer({ continue: false })).text).toContain("altogether");
    expect(says("SessionStart", ended(0, ["Branch: main"])).text).toContain("reads what it wrote");
    expect(says("PostToolUse", ended(0, ["done"])).text).not.toContain("reads");
  });
});
