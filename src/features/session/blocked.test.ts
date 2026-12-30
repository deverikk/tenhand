import { describe, expect, it } from "vitest";
import { blockedBy, blockedOf, blockedText, readBlocked } from "./blocked";
import { foldsOf } from "./folding";
import { newTurn } from "./messages";
import type { SDKMessage } from "./protocol";
import { applyToTurns } from "./subagents";
import type { ToolCall } from "./ToolCard";
import { opensItself, toolFact } from "./toolFacts";

const said = (output: string) => {
  const found = readBlocked(output);
  return found && blockedText(found);
};
const RULE = "Permission to use Bash with command echo hi has been denied.";
const AUTO = "Permission for this action was denied by the Claude Code auto mode classifier. Reason: ";

const bash = (id: string, more: Partial<ToolCall> = {}): ToolCall => ({
  kind: "tool",
  id,
  name: "Bash",
  summary: "echo hi",
  status: "done",
  input: { command: "echo hi" },
  ...more,
});
const denied = (toolId: string, more = {}) =>
  ({ type: "system", subtype: "permission_denied", tool_use_id: toolId, message: RULE, ...more }) as SDKMessage;

describe("a step Claude Code blocked", () => {
  it("says who blocked it, and why", () => {
    expect(said(`${AUTO}[Destructive or Unwanted Actions]. If you have other tasks that don't depend on it`)).toBe(
      "Auto mode blocked this: Destructive or unwanted actions",
    );
    expect(said(`${AUTO}Pushes to main. If you have other tasks`)).toBe("Auto mode blocked this: Pushes to main");
    expect(said(`${AUTO}[Cannot be checked] This action clicks`)).toBe(
      "Auto mode blocked this: It had no way to check this step",
    );
    expect(said(RULE)).toBe("A permission rule blocked this");
    expect(
      said("Permission to use Bash has been denied because Claude Code is running in don't ask mode. IMPORTANT: You"),
    ).toBe("Blocked, because this session only runs what is already allowed");
    expect(
      said("Permission for this command was denied by a built-in Claude Code safety check, not by the user."),
    ).toBe("A safety check in Claude Code blocked this");
    expect(said("Permission to use Bash denied by plugin privacy: It holds an address.")).toBe(
      "Claude Code blocked this: It holds an address",
    );
  });

  it("leaves other failures alone", () => {
    expect(said("Permission denied (publickey).")).toBeNull();
    expect(said("Exit code 1")).toBeNull();
    expect(readBlocked(undefined)).toBeNull();
    expect(blockedOf(bash("t", { output: RULE }))).toBeNull();
  });

  it("goes by the kind when the words are new", () => {
    const message = { message: "No.", decision_reason_type: "classifier", decision_reason: "Looks risky." };
    expect(blockedBy(denied("t", message) as never)).toEqual({ by: "auto", reason: "Looks risky" });
  });

  it("marks the step, also one of a subagent", () => {
    const turn = newTurn("");
    const work = newTurn("");
    work.items.push(bash("inner", { status: "running" }));
    turn.items.push(bash("outer"), bash("agent", { name: "Agent", agent: { work } }));
    applyToTurns([turn], denied("inner"), "");
    expect(work.items[0]).toMatchObject({ blocked: { by: "rule" } });
    expect(turn.items[0]).not.toHaveProperty("blocked");
  });

  it("keeps its own row on every level, closed", () => {
    const blocked = bash("b", { status: "failed", output: RULE, startedAt: 1 });
    const items = [bash("1"), bash("2"), blocked, bash("3"), bash("4")];
    for (const detail of ["summary", "normal"] as const) {
      expect(foldsOf(items, detail).map((fold) => fold.items.length)).toEqual([2, 2]);
    }
    expect(toolFact(blocked)?.text).toBe("Blocked");
    expect(opensItself(blocked)).toBe(false);
  });
});
