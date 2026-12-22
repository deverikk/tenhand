import { describe, expect, it } from "vitest";
import {
  checkTime,
  endOf,
  failedChecks,
  fixPrompt,
  gateResult,
  keepTail,
  outcomeOf,
  problemLine,
  savedChecks,
  type CheckOutcome,
  type CheckResult,
} from "./checks";

const result = (name: string, outcome: CheckOutcome, output: string[] = []): CheckResult => ({
  name,
  command: `npm run ${name.toLowerCase()}`,
  outcome,
  passed: outcome === "passed",
  ms: 12_000,
  minutes: 10,
  output,
});

describe("saved results", () => {
  it("reads the saved run and ignores anything that isn't one", () => {
    const results = [result("Tests", "passed"), result("Lint", "failed", ["src/a.ts: 3 errors"])];
    expect(savedChecks({ checks: JSON.stringify(results) })).toEqual(results);
    expect(savedChecks({ checks: null })).toEqual([]);
    expect(savedChecks({ checks: "{oops" })).toEqual([]);
    expect(failedChecks(results).map((check) => check.name)).toEqual(["Lint"]);
  });

  it("understands runs saved before checks had limits", () => {
    const old = { name: "Tests", command: "npm test", passed: false, ms: 1, output: [] };
    expect(outcomeOf(old)).toBe("failed");
    expect(outcomeOf({ ...old, passed: true })).toBe("passed");
    expect(problemLine([old])).toBe("Checks failed · Tests");
  });

  it("keeps only the last lines of output", () => {
    let lines: string[] = [];
    for (let i = 0; i < 50; i++) lines = keepTail(lines, `line ${i}`);
    expect(lines).toHaveLength(40);
    expect(lines[0]).toBe("line 10");
  });
});

describe("how a check ends", () => {
  it("passes only when the command exits with 0", () => {
    expect(endOf({ how: "exited", code: 0 })).toBe("passed");
    expect(endOf({ how: "exited", code: 1 })).toBe("failed");
    expect(endOf({ how: "stopped" })).toBe("stopped");
    expect(endOf({ how: "timedOut" })).toBe("timedOut");
  });

  it("never lets a stopped or timed-out run through the gate", () => {
    const passed = result("Typecheck", "passed");
    expect(gateResult([])).toBe("none");
    expect(gateResult([passed])).toBe("passed");
    expect(gateResult([passed, result("Tests", "timedOut")])).toBe("failed");
    expect(gateResult([passed, result("Tests", "stopped"), result("Lint", "notRun")])).toBe("stopped");
    expect(gateResult([passed, result("Lint", "notRun")])).toBe("stopped");
  });

  it("tells failed, ran too long and stopped apart in words", () => {
    const late = result("Tests", "timedOut");
    expect(problemLine([late])).toBe("Tests ran too long, stopped after 10 min");
    expect(problemLine([result("Lint", "failed"), late])).toBe(
      "Checks failed · Lint · Tests ran too long, stopped after 10 min",
    );
    expect(problemLine([result("Tests", "stopped"), result("Lint", "notRun")])).toBe("You stopped the checks");
    expect(problemLine([])).toBe("");
  });
});

describe("checkTime", () => {
  const running = { status: "running", startedAt: 0, ms: null, minutes: 10 } as const;

  it("shows the limit only once half of it is gone", () => {
    expect(checkTime(running, 299_000)).toBe("4:59");
    expect(checkTime(running, 372_000)).toBe("6:12 of 10 min");
    expect(checkTime({ ...running, minutes: 0 }, 3_600_000)).toBe("60:00");
  });

  it("says how a check ended", () => {
    const ended = { startedAt: 0, ms: 372_000, minutes: 10 };
    expect(checkTime({ ...ended, status: "passed", ms: 12_300 }, 0)).toBe("12 s");
    expect(checkTime({ ...ended, status: "stopped" }, 0)).toBe("Stopped at 6:12");
    expect(checkTime({ ...ended, status: "notRun", ms: null }, 0)).toBe("Didn't run");
  });
});

describe("fixPrompt", () => {
  it("asks the agent to fix what failed or ran too long, with its output", () => {
    const prompt = fixPrompt([
      result("Typecheck", "passed"),
      result("Lint", "failed", ["src/a.ts: 3 errors"]),
      result("Tests", "timedOut", ["search.test.ts …"]),
    ]);
    expect(prompt).toContain("### Lint (`npm run lint`)");
    expect(prompt).toContain("src/a.ts: 3 errors");
    expect(prompt).toContain("it ran longer than 10 min");
    expect(prompt).not.toContain("Typecheck");
  });
});
