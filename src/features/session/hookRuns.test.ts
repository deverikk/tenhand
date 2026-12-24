import { describe, expect, it } from "vitest";
import { hookRun, lastStep, parseShowingHooks } from "./hookRuns";
import type { TurnItem } from "./messages";
import type { HookResponse } from "./protocol";

const ran = (event: string, fields: Partial<HookResponse> = {}, about = "") =>
  hookRun({
    hook_event: event,
    hook_name: about ? `${event}:${about}` : event,
    stdout: "",
    stderr: "",
    exit_code: 0,
    outcome: "success",
    uuid: "h",
    ...fields,
  } as HookResponse);
const json = (value: object) => ({ stdout: `${JSON.stringify(value)}\n` });

describe("hookRun", () => {
  it("stays quiet about a hook that did its job", () => {
    expect(ran("PostToolUse", { stdout: "Formatted\n", ms: 300 }, "Edit")).toEqual({
      kind: "hook",
      id: "h",
      when: "after Edit",
      result: "quiet",
      outcome: "ran",
      text: "Formatted",
      ms: 300,
    });
  });

  it("tells what a hook stopped, in its own words", () => {
    const code2 = { exit_code: 2, outcome: "error" as const, stderr: "Found a key\n" };
    const text = "Found a key";
    expect(ran("PreToolUse", code2, "Write")).toMatchObject({ result: "stopped", outcome: "stopped the step", text });
    expect(ran("PostToolUse", code2, "Write")).toMatchObject({ result: "told", outcome: "told Claude", text });
    expect(ran("SessionStart", code2)).toMatchObject({ result: "broken", outcome: "failed with code 2" });
    const denied = { hookSpecificOutput: { permissionDecision: "deny", permissionDecisionReason: "No writes" } };
    expect(ran("PreToolUse", json(denied), "Write")).toMatchObject({ result: "stopped", text: "No writes" });
    expect(ran("Stop", json({ decision: "block", reason: "Run the tests" }))).toMatchObject({
      outcome: "sent Claude back to work",
      text: "Run the tests",
    });
    expect(ran("Stop", json({ continue: false, stopReason: "Enough" }))).toMatchObject({ text: "Enough" });
  });

  it("tells what a hook gave Claude or decided", () => {
    expect(ran("UserPromptSubmit", { stdout: "Tax\n" })).toMatchObject({ result: "told", text: "Tax" });
    expect(ran("PostToolUse", json({ hookSpecificOutput: { additionalContext: "Tax" } }))).toMatchObject({
      when: "after a step",
      result: "told",
      text: "Tax",
    });
    expect(ran("PreToolUse", json({ hookSpecificOutput: { permissionDecision: "allow" } }))).toMatchObject({
      outcome: "allowed it without asking",
    });
    expect(ran("PostToolUse", json({}))).toMatchObject({ result: "quiet", text: "" });
  });

  it("points out a hook that broke", () => {
    expect(ran("PostToolUse", { exit_code: 1, outcome: "error", stderr: "no such file" })).toMatchObject({
      result: "broken",
      outcome: "failed with code 1",
      text: "no such file",
    });
    expect(ran("Notification", { exit_code: 1, outcome: "cancelled" })).toMatchObject({ outcome: "didn't finish" });
  });
});

describe("lastStep", () => {
  it("looks past hooks", () => {
    const items: TurnItem[] = [{ kind: "text", text: "Hi" }, ran("Stop")];
    expect(lastStep(items)).toBe(items[0]);
  });
});

describe("parseShowingHooks", () => {
  it("is off unless turned on", () => {
    expect([null, "{", '{"all":1}', '{"all":true}'].map((raw) => parseShowingHooks(raw).all)).toEqual([
      false,
      false,
      false,
      true,
    ]);
  });
});
