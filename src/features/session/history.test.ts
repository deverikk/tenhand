import { describe, expect, it } from "vitest";
import {
  deleteWarning,
  hasMatch,
  markedParts,
  sessionPlace,
  sessionTitle,
  timeAgo,
  type SessionSummary,
} from "./history";

const session = (change: Partial<SessionSummary> = {}): SessionSummary => ({
  id: "s1",
  title: null,
  worktree: null,
  branch: null,
  parent: null,
  port: null,
  folder: null,
  outcome: null,
  limitReached: false,
  onBoard: false,
  pinned: false,
  unread: false,
  group: null,
  archivedAt: null,
  pickedUpAt: null,
  createdAt: 0,
  updatedAt: 0,
  costUsd: 0,
  ...change,
});

describe("sessionTitle", () => {
  it("uses the saved title", () => {
    expect(sessionTitle(session({ title: "Fix the login bug" }))).toBe("Fix the login bug");
  });

  it("falls back when there is no title yet", () => {
    expect(sessionTitle(session())).toBe("Untitled session");
    expect(sessionTitle(session({ title: "  " }))).toBe("Untitled session");
  });
});

describe("sessionPlace", () => {
  it("names the folder", () => {
    expect(sessionPlace(session({ folder: "C:\\Users\\me\\Tenhand\\" }))).toBe("Tenhand");
  });

  it("says when there is no folder", () => {
    expect(sessionPlace(session())).toBe("No folder");
  });
});

describe("deleteWarning", () => {
  it("says the transcript goes too", () => {
    expect(deleteWarning(session({ title: "Fix it", folder: "C:\work" }))).toBe(
      "Its conversation and Claude Code's transcript are removed from this computer. Files it changed stay as they are.",
    );
  });

  it("mentions the scratch folder of a session without a folder", () => {
    expect(deleteWarning(session())).toContain("and its scratch folder");
  });
});

describe("timeAgo", () => {
  const now = new Date(2026, 11, 7, 18, 0).getTime();
  const minutes = (n: number) => now - n * 60_000;

  it("counts minutes, hours and days", () => {
    expect(timeAgo(now - 20_000, now)).toBe("Just now");
    expect(timeAgo(minutes(5), now)).toBe("5 min ago");
    expect(timeAgo(minutes(59), now)).toBe("59 min ago");
    expect(timeAgo(minutes(60), now)).toBe("1 h ago");
    expect(timeAgo(minutes(23 * 60 + 59), now)).toBe("23 h ago");
    expect(timeAgo(minutes(3 * 24 * 60), now)).toBe("3 d ago");
  });

  it("treats a clock running behind as just now", () => {
    expect(timeAgo(now + 5_000, now)).toBe("Just now");
  });

  it("shows the date after a week, with the year only when it differs", () => {
    const sameYear = new Date(2026, 10, 2).getTime();
    const lastYear = new Date(2025, 10, 2).getTime();
    expect(timeAgo(sameYear, now)).toBe(
      new Date(sameYear).toLocaleDateString(undefined, { month: "short", day: "numeric" }),
    );
    expect(timeAgo(lastYear, now)).toContain("2025");
  });
});

describe("markedParts", () => {
  it("splits a snippet around its matches", () => {
    expect(markedParts("The \u0002cookie\u0003 and \u0002cookies\u0003")).toEqual([
      { text: "The ", match: false },
      { text: "cookie", match: true },
      { text: " and ", match: false },
      { text: "cookies", match: true },
    ]);
  });

  it("keeps text without matches whole", () => {
    expect(markedParts("Fix it")).toEqual([{ text: "Fix it", match: false }]);
    expect(markedParts("")).toEqual([]);
    expect(hasMatch("Fix it")).toBe(false);
    expect(hasMatch("\u0002Fix\u0003 it")).toBe(true);
  });
});
