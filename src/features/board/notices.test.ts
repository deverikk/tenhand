import { describe, expect, it } from "vitest";
import type { Card } from "./cards";
import { checksFailed, planReady, readyForReview } from "./notices";

const card = { title: "Tray icon", filesChanged: 6 } as Card;

describe("card toasts", () => {
  it("says a plan is ready with its steps and lets you approve it", () => {
    const notice = planReady(card, "s1", {
      kind: "plan",
      requestId: "r1",
      input: {},
      plan: "1. Store\n2. Icons\n3. Menu\n4. Tests",
    });
    expect([notice.title, notice.body, notice.urgent]).toEqual(["Plan ready", "Tray icon · 4 steps", true]);
    expect(notice.actions.map((action) => action.label)).toEqual(["Approve plan", "Open"]);
    expect(notice.actions[0]).toMatchObject({ command: "board.approvePlan", args: { sessionId: "s1" } });
  });

  it("names the failed checks and offers a fix", () => {
    const notice = checksFailed(card, "s1", [
      { name: "Lint", command: "npm run lint", passed: false, ms: 1, output: [] },
      { name: "Tests", command: "npm test", passed: false, ms: 1, output: [] },
    ]);
    expect([notice.kind, notice.body]).toEqual(["failed", "Tray icon · Lint, Tests"]);
    expect(notice.actions[0].command).toBe("board.fixChecks");
  });

  it("only offers Review once it's ready", () => {
    expect(readyForReview(card, "s1", true).body).toBe("Tray icon · 6 files, checks passed");
    expect(readyForReview({ ...card, filesChanged: null }, "s1", false).body).toBe("Tray icon");
    expect(readyForReview(card, "s1", false).actions.map((action) => action.label)).toEqual(["Review"]);
  });
});
