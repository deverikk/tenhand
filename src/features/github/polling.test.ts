import { describe, expect, it, vi } from "vitest";
import type { PullList } from "./pulls";

const calls: [string, unknown][] = [];
let changed = false;
let running = 0;
let failedNames: string[] = [];
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (command: string, args: unknown) => {
    calls.push([command, args]);
    if (command === "github_repo") return "deverikk/tenhand";
    if (command === "github_pulls_changed") return changed;
    return list(running, failedNames);
  },
}));

const { anyRunning, AWAY_EVERY, dueAt, needsFullRead, OPEN_EVERY, pollDelay, RUNNING_EVERY } =
  await import("./polling");
const { pullStore } = await import("./pullStore");

function list(running: number, failedNames: string[] = []): PullList {
  return {
    viewer: "deverikk",
    openIssues: 0,
    pulls: [
      {
        number: 1,
        title: "t",
        url: "",
        draft: false,
        merged: false,
        updatedAt: "",
        mergedAt: null,
        head: "b",
        author: "deverikk",
        reviewDecision: null,
        reviewRequested: [],
        changesRequestedBy: [],
        approvedBy: [],
        unresolvedThreads: 0,
        checks: { passed: 1, failed: failedNames.length, running, failedNames },
        mergeable: "MERGEABLE",
        comments: 0,
        lastCommenter: null,
      },
    ],
  } as unknown as PullList;
}

describe("how often GitHub is asked", () => {
  it("speeds up while checks run and slows down when nobody is looking", () => {
    expect(pollDelay({ away: false, running: false })).toBe(OPEN_EVERY);
    expect(pollDelay({ away: false, running: true })).toBe(RUNNING_EVERY);
    expect(pollDelay({ away: true, running: true })).toBe(AWAY_EVERY);
  });

  it("waits until GitHub says it may be asked again", () => {
    expect(dueAt(1_000, 10_000, null)).toBe(11_000);
    expect(dueAt(1_000, 10_000, 500_000)).toBe(500_000);
  });

  it("reads the whole list while checks run or when the last full read is old", () => {
    expect(needsFullRead(true, 0, 1)).toBe(true);
    expect(needsFullRead(false, undefined, 1)).toBe(true);
    expect(needsFullRead(false, 0, AWAY_EVERY - 1)).toBe(false);
    expect(needsFullRead(false, 0, AWAY_EVERY)).toBe(true);
    expect(anyRunning(list(2))).toBe(true);
    expect(anyRunning(list(0))).toBe(false);
  });

  it("asks cheaply first and reads the list only when something changed", async () => {
    await pullStore.open("C:/repo");
    calls.length = 0;
    await pullStore.poll();
    expect(calls.map(([command]) => command)).toEqual(["github_pulls_changed"]);

    calls.length = 0;
    changed = true;
    await pullStore.poll();
    expect(calls.map(([command]) => command)).toEqual(["github_pulls_changed", "github_pull_requests"]);
  });

  it("tells listeners what changed between two reads, not on the first", async () => {
    const heard: string[] = [];
    const stop = pullStore.onNotices((notices) => heard.push(...notices.map((notice) => notice.title)));
    await pullStore.refresh();
    expect(heard).toEqual([]);
    failedNames = ["lint"];
    await pullStore.refresh();
    expect(heard).toEqual(["lint failed"]);
    stop();
  });
});
