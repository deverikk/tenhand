import { describe, expect, it, vi } from "vitest";

vi.mock("./cards", () => ({ board: {} }));
vi.mock("./openCard", () => ({ openCard: vi.fn() }));
vi.mock("../../core", () => ({ executeCommand: vi.fn() }));

const { failedChecks, fixPrompt, formatSeconds, keepTail, savedChecks } = await import("./gate");

describe("quality gate results", () => {
  it("reads the saved run and ignores anything that isn't one", () => {
    const results = [
      { name: "Tests", command: "npm test", passed: true, ms: 12_000, output: [] },
      { name: "Lint", command: "npm run lint", passed: false, ms: 3_000, output: ["src/a.ts: 3 errors"] },
    ];
    expect(savedChecks({ checks: JSON.stringify(results) })).toEqual(results);
    expect(savedChecks({ checks: null })).toEqual([]);
    expect(savedChecks({ checks: "{oops" })).toEqual([]);
    expect(failedChecks(results).map((check) => check.name)).toEqual(["Lint"]);
  });

  it("asks the agent to fix what failed, with its output", () => {
    const prompt = fixPrompt([
      { name: "Lint", command: "npm run lint", passed: false, ms: 3_000, output: ["src/a.ts: 3 errors"] },
    ]);
    expect(prompt).toContain("### Lint (`npm run lint`)");
    expect(prompt).toContain("src/a.ts: 3 errors");
  });

  it("keeps only the last lines of output and reads times in seconds", () => {
    let lines: string[] = [];
    for (let i = 0; i < 50; i++) lines = keepTail(lines, `line ${i}`);
    expect(lines).toHaveLength(40);
    expect(lines[0]).toBe("line 10");
    expect(formatSeconds(12_300)).toBe("12s");
    expect(formatSeconds(200)).toBe("1s");
    expect(formatSeconds(125_000)).toBe("2m");
  });
});
