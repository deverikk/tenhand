import { describe, expect, it, vi } from "vitest";
import type { Card } from "./cards";

vi.mock("../../core", () => ({ events: { on: vi.fn() } }));

const { canOpenPull, FILL_IN, fillHint, fromCard, nextToFill, partsToFill, pushHint } = await import("./pull");

const card = (fields: Partial<Card>) => ({ worktree: "C:/wt", pullNumber: null, base: "main", ...fields }) as Card;

describe("opening a pull request from a card", () => {
  it("is offered for a started card without one", () => {
    expect(canOpenPull(card({}))).toBe(true);
    expect(canOpenPull(card({ worktree: null }))).toBe(false);
    expect(canOpenPull(card({ pullNumber: 118 }))).toBe(false);
    expect(fromCard(card({ base: null }), async () => {}).base).toBe("main");
    expect(fromCard(card({ base: "develop" }), async () => {}).base).toBe("develop");
  });

  it("says what pushing will do and what stays out", () => {
    const plan = { branch: "feat/x", repo: "a/b", unpushed: 2, uncommitted: 0 };
    expect(pushHint(plan)).toBe("Pushes 2 commits first.");
    expect(pushHint({ ...plan, unpushed: 0 })).toBe("The branch is pushed already.");
    expect(pushHint({ ...plan, unpushed: 1, uncommitted: 1 })).toBe(
      "Pushes 1 commit first. 1 uncommitted file stays out; commit first to include them.",
    );
  });
});

describe("parts only you can fill in", () => {
  const body = `## Tested\n${FILL_IN}\n## Notes\n${FILL_IN}`;

  it("are counted", () => {
    expect(partsToFill("## What")).toBe(0);
    expect(fillHint(body)).toBe("2 parts to fill in");
    expect(fillHint(FILL_IN)).toBe("1 part to fill in");
  });

  it("are found one after the other, then from the top again", () => {
    const first = nextToFill(body, 0);
    const second = nextToFill(body, first + FILL_IN.length);
    expect(second).toBeGreaterThan(first);
    expect(nextToFill(body, second + FILL_IN.length)).toBe(first);
  });
});
