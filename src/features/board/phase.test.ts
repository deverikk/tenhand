import { describe, expect, it } from "vitest";
import { columnFor, formatRunTime, isFailure, moveActions, phaseLine, runTime } from "./columns";

describe("columnFor", () => {
  it("keeps working sessions in Running", () => {
    expect(columnFor({ kind: "starting" })).toBe("running");
    expect(columnFor({ kind: "running" })).toBe("running");
  });

  it("puts anything waiting on you, failures included, in Needs you", () => {
    expect(columnFor({ kind: "permission", detail: "Claude wants to run a command" })).toBe("needs-you");
    expect(columnFor({ kind: "setup-failed", how: "failed" })).toBe("needs-you");
    expect(columnFor({ kind: "failed", detail: "exited with code 1" })).toBe("needs-you");
    expect(columnFor({ kind: "stopped" })).toBe("needs-you");
  });

  it("sends only a clean finish to Review", () => {
    expect(columnFor({ kind: "done" })).toBe("review");
    expect(columnFor(null)).toBeNull();
  });
});

describe("phaseLine", () => {
  it("reads like the card's status line", () => {
    expect(phaseLine({ kind: "starting" })).toBe("Creating worktree");
    expect(phaseLine({ kind: "failed", detail: "exited with code 1" })).toBe("Run stopped · exited with code 1");
    expect(phaseLine({ kind: "failed", detail: "" })).toBe("Run stopped");
    expect(isFailure({ kind: "setup-failed", how: "failed" })).toBe(true);
    expect(phaseLine({ kind: "setup-failed", how: "timedOut" })).toBe("Couldn't start · setup ran too long");
    expect(phaseLine({ kind: "setup-failed", how: "stopped" })).toBe("Couldn't start · you stopped setup");
    expect(isFailure({ kind: "setup-failed", how: "stopped" })).toBe(false);
    expect(isFailure({ kind: "permission", detail: "x" })).toBe(false);
  });
});

describe("run time", () => {
  it("adds the running stretch to what was saved", () => {
    expect(runTime({ runMs: 60_000, runningSince: null }, 999_999)).toBe(60_000);
    expect(runTime({ runMs: 60_000, runningSince: 1_000 }, 121_000)).toBe(180_000);
  });

  it("reads in minutes and hours", () => {
    expect(formatRunTime(30_000)).toBe("<1m");
    expect(formatRunTime(12 * 60_000)).toBe("12m");
    expect(formatRunTime(65 * 60_000)).toBe("1h 5m");
    expect(formatRunTime(120 * 60_000)).toBe("2h");
  });
});

describe("moveActions", () => {
  it("offers every column and says why some are off", () => {
    const moved: string[] = [];
    const menu = moveActions("review", (to) => moved.push(to));
    expect(menu.map((item) => item.label)).toEqual(["Backlog", "Running", "Needs you", "Review", "Done"]);
    expect(menu[3].disabledReason).toBe("It's here now");
    expect(menu[1].disabledReason).toBeUndefined();
    expect(moveActions("done", () => {})[1].disabledReason).toBe("Start the task to run it");
    expect(menu[4].disabledReason).toBeUndefined();
    menu[4].run();
    expect(moved).toEqual(["done"]);
  });
});
