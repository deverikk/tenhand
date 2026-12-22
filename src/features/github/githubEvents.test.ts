import { describe, expect, it } from "vitest";
import { decodeTarget, encodeTarget, noticesBetween } from "./githubEvents";
import type { Pull, PullList } from "./pulls";

const pull = (patch: Partial<Pull> = {}): Pull => ({
  number: 112,
  title: "Search sessions by title",
  url: "",
  draft: false,
  merged: false,
  author: "deverikk",
  head: "feat/search",
  updatedAt: "",
  mergedAt: null,
  reviewDecision: null,
  reviewRequested: [],
  changesRequestedBy: [],
  approvedBy: [],
  unresolvedThreads: 0,
  checks: { passed: 3, failed: 0, running: 2, failedNames: [] },
  mergeable: "MERGEABLE",
  comments: 0,
  lastCommenter: null,
  ...patch,
});

const list = (...pulls: Pull[]): PullList => ({
  viewer: "deverikk",
  pulls,
  openIssues: 0,
  openPulls: pulls.length,
  nextOpen: null,
  nextMerged: null,
});
const kinds = (before: Pull, after: Pull) =>
  noticesBetween("deverikk/tenhand", list(before), list(after)).map((notice) => notice.kind);

describe("GitHub events from two reads of the list", () => {
  it("tells you when checks on your pull request fail, once", () => {
    const failing = pull({ checks: { passed: 3, failed: 1, running: 1, failedNames: ["test / windows"] } });
    const [notice] = noticesBetween("deverikk/tenhand", list(pull()), list(failing));
    expect(notice).toEqual({
      kind: "checksFailed",
      title: "test / windows failed",
      body: "#112 Search sessions by title",
      target: { repo: "deverikk/tenhand", number: 112, tab: "checks" },
    });
    expect(kinds(failing, failing)).toEqual([]);
  });

  it("tells you when a review is asked of you, on anyone's pull request", () => {
    expect(kinds(pull({ author: "mira" }), pull({ author: "mira", reviewRequested: ["deverikk"] }))).toEqual([
      "reviewRequested",
    ]);
  });

  it("tells you about changes requested and new comments, not your own", () => {
    const asked = noticesBetween(
      "a/b",
      list(pull()),
      list(pull({ changesRequestedBy: ["mira"], unresolvedThreads: 2, comments: 2, lastCommenter: "mira" })),
    );
    expect(asked.map((notice) => [notice.kind, notice.title, notice.body])).toEqual([
      ["changesRequested", "mira requested changes", "#112 · 2 open threads"],
    ]);
    expect(kinds(pull(), pull({ comments: 1, lastCommenter: "jonas" }))).toEqual(["newComment"]);
    expect(kinds(pull(), pull({ comments: 1, lastCommenter: "deverikk" }))).toEqual([]);
  });

  it("tells you when your pull request becomes ready to merge or gets a conflict", () => {
    const passed = { passed: 5, failed: 0, running: 0, failedNames: [] };
    const ready = noticesBetween("a/b", list(pull()), list(pull({ checks: passed, approvedBy: ["mira"] })));
    expect(ready.map((notice) => [notice.kind, notice.body])).toEqual([
      ["readyToMerge", "Checks passed · approved by mira"],
    ]);
    expect(kinds(pull({ checks: passed }), pull({ checks: passed, mergeable: "CONFLICTING" }))).toEqual(["conflict"]);
    expect(kinds(pull({ checks: passed, mergeable: "UNKNOWN" }), pull({ checks: passed }))).toEqual(["readyToMerge"]);
  });

  it("ignores other people's pull requests, merged ones and ones it hasn't seen before", () => {
    const failing = { passed: 0, failed: 1, running: 0, failedNames: ["lint"] };
    expect(kinds(pull({ author: "mira" }), pull({ author: "mira", checks: failing }))).toEqual([]);
    expect(kinds(pull(), pull({ merged: true, checks: failing }))).toEqual([]);
    expect(noticesBetween("a/b", list(), list(pull({ checks: failing })))).toEqual([]);
  });

  it("round-trips where a notification opens", () => {
    const target = { repo: "a/b", number: 7, tab: "checks" as const };
    expect(decodeTarget(encodeTarget(target))).toEqual(target);
    expect(decodeTarget("not json")).toBeNull();
    expect(decodeTarget(null)).toBeNull();
  });
});
