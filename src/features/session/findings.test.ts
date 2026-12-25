import { describe, expect, it } from "vitest";
import {
  decidedText,
  endedNotice,
  foundNothing,
  leftOutTexts,
  leftToDecide,
  placeNow,
  progressText,
  reviewable,
  reviewModel,
  unreadText,
  unreadTitle,
  waitsUntil,
  type Finding,
  type ReviewOutcome,
} from "./findings";
import type { ReviewComment } from "./comments";
import type { ModelOption } from "./protocol";
import type { ChangedFile, FileVersions } from "./review";

const finding = (more: Partial<Finding> = {}): Finding => ({
  id: 1,
  file: "a.ts",
  side: "new",
  line: 2,
  endLine: 3,
  snippet: "two\nthree",
  title: "Wrong",
  detail: "It fails.",
  importance: "high",
  status: "open",
  commentId: null,
  ...more,
});

const versions = (after: string | null, before: string | null = null): FileVersions => ({
  before,
  after,
  binary: false,
  tooBig: false,
});

const outcome = (more: Partial<ReviewOutcome> = {}): ReviewOutcome => ({
  reason: "completed",
  error: null,
  resetsAt: null,
  done: ["a.ts"],
  unread: [],
  unfit: [],
  misplaced: 0,
  usd: 0.1,
  at: 0,
  ...more,
});

describe("placeNow", () => {
  it("keeps a comment where its code still is, whatever the line endings", () => {
    expect(placeNow(finding(), versions("one\r\ntwo\r\nthree\r\n"))).toEqual({ line: 2, endLine: 3, changed: false });
  });

  it("follows code that only moved", () => {
    expect(placeNow(finding(), versions("new\nnew\none\ntwo\nthree"))).toEqual({ line: 4, endLine: 5, changed: false });
  });

  it("says when the code changed, is there twice or went away", () => {
    for (const text of ["one\ntwo\n3", "two\nthree\nx\ntwo\nthree", "", null]) {
      expect(placeNow(finding(), versions(text)).changed).toBe(true);
    }
    expect(placeNow(finding(), null).changed).toBe(true);
  });

  it("looks for removed lines in the old version", () => {
    const removed = finding({ side: "old" });
    expect(placeNow(removed, versions(null, "one\ntwo\nthree")).changed).toBe(false);
    expect(placeNow(removed, versions("one\ntwo\nthree", "one")).changed).toBe(true);
  });

  it("doesn't guess about a file that is too big to read", () => {
    expect(placeNow(finding(), { ...versions(null), tooBig: true }).changed).toBe(false);
  });
});

it("reviews only files with text somebody wrote", () => {
  const file = (path: string, added: number | null = 1): ChangedFile => ({
    path,
    oldPath: null,
    status: "M",
    added,
    removed: 0,
    similarity: null,
  });
  const files = [file("a.ts"), file("package-lock.json"), file("logo.png", null)];
  expect(reviewable(files).map((one) => one.path)).toEqual(["a.ts"]);
});

it("counts what is left to decide", () => {
  expect(leftToDecide([])).toBe("");
  expect(leftToDecide([finding(), finding({ status: "dismissed" })])).toBe("1 to decide");
  expect(leftToDecide([finding({ status: "accepted" })])).toBe("All decided");
});

it("follows an accepted comment, which can be undone until it is sent", () => {
  const accepted = finding({ status: "accepted", commentId: 7 });
  const comment = (status: string) => [{ id: 7, status } as ReviewComment];
  expect(decidedText(finding({ status: "dismissed" }), [])).toEqual({ text: "Dismissed", undo: true });
  expect(decidedText(accepted, comment("pending")).undo).toBe(true);
  expect(decidedText(accepted, comment("sent"))).toEqual({ text: "Accepted. With the agent", undo: false });
  expect(decidedText(accepted, comment("addressed")).undo).toBe(false);
});

it("says how far it is", () => {
  const running = { startedAt: 0, files: ["a", "b"], later: [], unfit: [], reading: "b", done: ["a"], usd: null };
  expect(progressText(running, 1)).toBe("1 of 2 files read · 1 comment so far");
});

describe("an ended review", () => {
  const now = new Date(2026, 0, 5, 12).getTime();

  it("names a plan limit, and waits for it", () => {
    const limited = outcome({ reason: "limit", resetsAt: now + 3_600_000, unread: ["b.ts", "c.ts"] });
    expect(unreadTitle(limited)).toBe("2 files weren't read");
    expect(unreadText(limited, now)).toMatch(/^The plan limit was reached\. It can go on at .+\.$/);
    expect(waitsUntil(limited, now)).toBe(true);
    expect(waitsUntil(limited, now + 3_600_001)).toBe(false);
  });

  it("gives the error of one that failed", () => {
    expect(unreadText(outcome({ reason: "failed", error: "Please run /login" }), now)).toBe("Please run /login");
    expect(unreadTitle(outcome({ reason: "failed" }))).toBe("The review stopped early");
  });

  it("says what was left out", () => {
    expect(leftOutTexts(outcome())).toEqual([]);
    expect(leftOutTexts(outcome({ unfit: ["src/big.sql"], misplaced: 2 }))).toEqual([
      "Too long for Claude, or not text: big.sql. Have a look at it yourself.",
      "2 comments didn't fit any changed line, so they were left out.",
    ]);
  });

  it("only found nothing when it read everything", () => {
    expect(foundNothing({ running: null, outcome: outcome(), findings: [] })).toBe(true);
    expect(foundNothing({ running: null, outcome: outcome({ unread: ["b"] }), findings: [] })).toBe(false);
    expect(foundNothing({ running: null, outcome: outcome({ reason: "stopped" }), findings: [] })).toBe(false);
  });

  it("is announced in a few words", () => {
    expect(endedNotice({ running: null, outcome: outcome(), findings: [finding()] })).toBe(
      "Claude left 1 comment to decide on.",
    );
    expect(endedNotice({ running: null, outcome: outcome(), findings: [] })).toBe("Claude found nothing to fix.");
    expect(endedNotice({ running: null, outcome: outcome({ reason: "limit" }), findings: [] })).toBe(
      "Claude's review stopped early.",
    );
  });
});

it("names the model behind the default", () => {
  const model = (value: string, displayName: string, resolvedModel: string) =>
    ({ value, displayName, resolvedModel, description: "" }) as ModelOption;
  const models = [model("default", "Default", "claude-x"), model("opus", "Opus", "claude-x")];
  expect(reviewModel(models, null)).toBe("Opus");
  expect(reviewModel(models, "opus")).toBe("Opus");
  expect(reviewModel([], null)).toBe("your usual model");
});
