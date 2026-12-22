import { describe, expect, it } from "vitest";
import { denialMessage } from "../../../sidecar/src/denial.ts";
import { newTurn, type Turn } from "./messages";
import { planChanges, planSteps, sameText, sentBackPlan, stepQuote, toggleQuote } from "./plan";

const plan = (id: string, text: string, output?: string) =>
  ({ kind: "tool", id, name: "ExitPlanMode", summary: "", status: "failed", input: { plan: text }, output }) as const;
const turn = (...items: Turn["items"]): Turn => ({ ...newTurn("Add sign-in"), items });

describe("planSteps", () => {
  it("lists a plan's top-level steps as plain text", () => {
    const text = "# Plan\n\n1. **Add** a tray state store\n   - detail\n2. Draw `idle` icons\n\n- Tests\n\nSome prose.";
    expect(planSteps(text)).toEqual(["Add a tray state store", "Draw idle icons", "Tests"]);
  });
});

describe("planChanges", () => {
  it("groups what stayed and marks what changed", () => {
    const { changes, removed } = planChanges(["a", "b", "c", "d"], ["a", "b", "guard", "d"]);
    expect(changes).toEqual([
      { kind: "same", from: 1, to: 2 },
      { kind: "changed", at: 3, step: "guard" },
      { kind: "same", from: 4, to: 4 },
    ]);
    expect(removed).toBe(0);
    expect(sameText({ from: 1, to: 2 })).toBe("1 and 2 stay the same");
    expect(sameText({ from: 1, to: 3 })).toBe("1 to 3 stay the same");
  });

  it("tells an added step from a changed one, and counts removed ones", () => {
    expect(planChanges(["a"], ["a", "b"]).changes[1]).toEqual({ kind: "new", at: 2, step: "b" });
    expect(planChanges(["a", "b"], ["a"]).removed).toBe(1);
  });
});

describe("sentBackPlan", () => {
  it("compares only with a plan you sent back", () => {
    const sentBack = plan("p1", "1. Old", denialMessage("ExitPlanMode", "Shorter"));
    expect(sentBackPlan([turn(sentBack, plan("p2", "1. New"))], "p2")).toBe("1. Old");
    expect(sentBackPlan([turn(plan("p1", "1. Old", "User has approved your plan."))], "p2")).toBe("");
    expect(sentBackPlan([], "p1")).toBe("");
  });
});

describe("toggleQuote", () => {
  it("adds a step on its own line and takes it out again", () => {
    const quote = stepQuote(2, "Rewrite the router");
    expect(quote).toBe('Step 3, "Rewrite the router": ');
    expect(toggleQuote("", quote)).toBe(quote);
    expect(toggleQuote("Shorter, please.", quote)).toBe(`Shorter, please.\n${quote}`);
    expect(toggleQuote(`Shorter, please.\n${quote}`, quote)).toBe("Shorter, please.");
  });
});
