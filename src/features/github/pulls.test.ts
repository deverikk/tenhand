import { describe, expect, it } from "vitest";
import {
  badgeOf,
  footerText,
  freshness,
  groupPulls,
  mergeLine,
  needsYou,
  stateOf,
  statusLine,
  type Pull,
  type PullDetail,
  type PullList,
} from "./pulls";

const NOW = Date.parse("2026-12-20T12:00:00Z");
const HOUR = 3_600_000;

const pull = (patch: Partial<Pull>): Pull => ({
  mergeable: null,
  comments: 0,
  lastCommenter: null,
  number: 1,
  title: "A change",
  url: "",
  draft: false,
  merged: false,
  author: "me",
  head: "feat/a",
  updatedAt: new Date(NOW - 2 * HOUR).toISOString(),
  mergedAt: null,
  reviewDecision: null,
  reviewRequested: [],
  changesRequestedBy: [],
  approvedBy: [],
  unresolvedThreads: 0,
  checks: null,
  ...patch,
});

const checks = (passed: number, failed: number, running: number) => ({ passed, failed, running, failedNames: [] });

describe("needsYou", () => {
  it("flags your failing or blocked pull requests and reviews asked of you", () => {
    expect(needsYou(pull({ checks: checks(2, 1, 0) }), "me")).toBe(true);
    expect(needsYou(pull({ changesRequestedBy: ["mira"] }), "me")).toBe(true);
    expect(needsYou(pull({ author: "mira", reviewRequested: ["me"] }), "me")).toBe(true);
  });

  it("leaves out drafts, others' work and merged ones", () => {
    expect(needsYou(pull({ draft: true, checks: checks(0, 1, 0) }), "me")).toBe(false);
    expect(needsYou(pull({ author: "mira", checks: checks(0, 1, 0) }), "me")).toBe(false);
    expect(needsYou(pull({ merged: true, reviewRequested: ["me"] }), "me")).toBe(false);
  });
});

describe("groupPulls", () => {
  const list: PullList = {
    viewer: "me",
    openIssues: 0,
    openPulls: 0,
    nextOpen: null,
    nextMerged: null,
    pulls: [
      pull({ number: 112, title: "Search sessions", checks: checks(6, 1, 0) }),
      pull({ number: 114, title: "Keep scrollback", checks: checks(4, 0, 3) }),
      pull({ number: 120, author: "mira", title: "Toast sounds", reviewRequested: ["me"] }),
      pull({ number: 121, author: "mira", title: "Other work" }),
      pull({ number: 110, merged: true, mergedAt: new Date(NOW - 20 * HOUR).toISOString() }),
      pull({ number: 90, merged: true, mergedAt: new Date(NOW - 10 * 24 * HOUR).toISOString() }),
    ],
  };
  const numbers = (groups: ReturnType<typeof groupPulls>) =>
    groups.map((group) => [group.id, group.pulls.map((p) => p.number)]);

  it("puts yours into needs you, waiting and merged this week", () => {
    expect(numbers(groupPulls(list, "yours", "", NOW))).toEqual([
      ["needs", [112]],
      ["waiting", [114]],
      ["merged", [110]],
    ]);
  });

  it("shows only reviews asked of you, or everything open", () => {
    expect(numbers(groupPulls(list, "review", "", NOW))).toEqual([["needs", [120]]]);
    expect(numbers(groupPulls(list, "all", "", NOW))).toEqual([
      ["needs", [112, 120]],
      ["waiting", [114, 121]],
      ["merged", [110]],
    ]);
  });

  it("filters by title or number", () => {
    expect(numbers(groupPulls(list, "all", "scroll", NOW))).toEqual([["waiting", [114]]]);
    expect(numbers(groupPulls(list, "all", "#11", NOW))).toEqual([
      ["needs", [112]],
      ["waiting", [114]],
      ["merged", [110]],
    ]);
  });
});

describe("statusLine", () => {
  it("says the most pressing thing first", () => {
    expect(statusLine(pull({ checks: checks(6, 1, 0), changesRequestedBy: ["mira"] }), "me", NOW)).toBe(
      "1 check failed",
    );
    expect(statusLine(pull({ changesRequestedBy: ["mira"] }), "me", NOW)).toBe("Changes requested by mira");
    expect(statusLine(pull({ author: "mira", reviewRequested: ["me"] }), "me", NOW)).toBe("mira asked for your review");
    expect(statusLine(pull({ checks: checks(4, 0, 3) }), "me", NOW)).toBe("Checks running · 4 of 7");
    expect(statusLine(pull({ draft: true }), "me", NOW)).toBe("Draft · 2 h ago");
    expect(statusLine(pull({ reviewDecision: "APPROVED", checks: checks(7, 0, 0) }), "me", NOW)).toBe(
      "Approved · ready to merge",
    );
    expect(statusLine(pull({}), "me", NOW)).toBe("Updated 2 h ago");
    expect(statusLine(pull({ merged: true, mergedAt: new Date(NOW - 3 * HOUR).toISOString() }), "me", NOW)).toBe(
      "Merged 3 h ago",
    );
  });
});

describe("badgeOf", () => {
  it("shows threads when changes were asked for, otherwise the checks", () => {
    expect(badgeOf(pull({ unresolvedThreads: 2, changesRequestedBy: ["mira"] }))).toBe("threads");
    expect(badgeOf(pull({ checks: checks(1, 1, 1) }))).toBe("failed");
    expect(badgeOf(pull({ checks: checks(1, 0, 1) }))).toBe("running");
    expect(badgeOf(pull({ checks: checks(3, 0, 0) }))).toBe("passed");
    expect(badgeOf(pull({}))).toBe(null);
    expect(badgeOf(pull({ merged: true, checks: checks(0, 3, 0) }))).toBe(null);
  });
});

describe("freshness", () => {
  it("counts seconds, then falls back to minutes", () => {
    expect(freshness(NOW - 12_000, NOW)).toBe("Updated 12 s ago");
    expect(freshness(NOW - 5 * 60_000, NOW)).toBe("Updated 5 min ago");
  });
});

describe("stateOf", () => {
  it("prefers merged, then closed, then draft", () => {
    expect(stateOf({ merged: true, draft: false, closed: true })).toBe("merged");
    expect(stateOf({ merged: false, draft: true, closed: true })).toBe("closed");
    expect(stateOf({ merged: false, draft: true })).toBe("draft");
    expect(stateOf({ merged: false, draft: false })).toBe("open");
  });
});

describe("mergeLine", () => {
  const detail = (patch: Partial<PullDetail>): PullDetail => ({
    number: 1,
    title: "",
    body: "",
    url: "",
    draft: false,
    merged: false,
    closed: false,
    author: "me",
    head: "feat/a",
    base: "main",
    sameRepo: true,
    headSha: "h",
    mergeBase: "b",
    additions: 0,
    deletions: 0,
    commits: 3,
    files: [],
    ...patch,
  });

  it("words it for you, for others and once merged", () => {
    expect(mergeLine(detail({}), "me")).toBe("You want to merge 3 commits");
    expect(mergeLine(detail({ author: "mira", commits: 1 }), "me")).toBe("mira wants to merge 1 commit");
    expect(mergeLine(detail({ merged: true }), "me")).toBe("You merged 3 commits");
  });
});

describe("footerText", () => {
  it("counts up from the last check as time passes", () => {
    const checked = NOW - 5_000;
    expect(footerText(checked, false, false, NOW)).toBe("Updated 5 s ago");
    expect(footerText(checked, true, false, NOW + 40_000)).toBe("Updated 45 s ago");
    expect(footerText(checked, false, false, NOW + 120_000)).toBe("Updated 2 min ago");
  });

  it("says when it hasn't checked yet or is offline", () => {
    expect(footerText(undefined, true, false, NOW)).toBe("Checking GitHub…");
    expect(footerText(undefined, false, false, NOW)).toBe("");
    expect(footerText(NOW, false, true, NOW)).toMatch(/^Offline · showing what we saw at /);
  });

  it("says when GitHub asked us to slow down, until that time passes", () => {
    expect(footerText(NOW - 5_000, false, false, NOW, NOW + 60_000)).toMatch(
      /^GitHub asked us to slow down\. Next check .+\.$/,
    );
    expect(footerText(NOW - 5_000, false, false, NOW, NOW - 1)).toBe("Updated 5 s ago");
  });
});
