import { describe, expect, it } from "vitest";
import type { SessionSummary } from "./history";
import {
  byUrgency,
  fixChecksPrompt,
  markDetail,
  parsePull,
  pullGroups,
  pullsIn,
  spokenMark,
  staleNote,
  type KnownPull,
  type MarkState,
  type PullMark,
} from "./pullMarks";

const NOW = Date.parse("2026-12-22T12:00:00Z");

const pull = (sessionId: string, number: number, state: MarkState, mark: Partial<PullMark> = {}): KnownPull => ({
  sessionId,
  repo: "deverikk/tenhand",
  number,
  checkedAt: NOW - 40 * 60_000,
  mark: {
    title: "feat(board): stop checks",
    state,
    failed: 0,
    running: 0,
    checks: 0,
    failedNames: [],
    at: "2026-12-22T11:55:00Z",
    ...mark,
  },
});

const session = (id: string) => ({ id, title: id }) as SessionSummary;

describe("byUrgency", () => {
  it("puts what asks for something first and leaves out what isn't read yet", () => {
    const states: MarkState[] = ["closed", "merged", "draft", "open", "ready", "failed"];
    const pulls = [...states.map((state, i) => pull("a", i + 1, state)), { ...pull("a", 9, "open"), mark: null }];
    expect(byUrgency(pulls).map((each) => each.mark.state)).toEqual([...states].reverse());
  });
});

describe("pullGroups", () => {
  const pulls: Record<string, KnownPull[]> = {
    top: [pull("top", 1, "merged")],
    sub: [pull("sub", 1, "merged"), pull("sub", 2, "failed")],
  };
  const of = (id: string) => pulls[id] ?? [];

  it("lets a folded session answer for its subsessions, counting a shared one once", () => {
    const all = pullsIn(pullGroups(session("top"), [session("sub"), session("none")], true, of));
    expect(all.map((each) => each.number)).toEqual([2, 1]);
    expect(spokenMark(all)).toBe("Checks failed, 2 pull requests");
  });

  it("stays quiet on an unfolded parent and shows a session's own", () => {
    expect(pullGroups(session("top"), [session("sub")], false, of)).toEqual([]);
    expect(pullsIn(pullGroups(session("top"), [], false, of))).toHaveLength(1);
  });
});

describe("markDetail", () => {
  it("says what is left to do", () => {
    expect(markDetail(pull("a", 1, "failed", { failed: 2, checks: 9 }).mark, NOW)).toBe("2 of 9 failed");
    expect(markDetail(pull("a", 1, "open", { running: 1 }).mark, NOW)).toBe("1 check left");
    expect(markDetail(pull("a", 1, "open").mark, NOW)).toBe("Open");
    expect(markDetail(pull("a", 1, "merged").mark, NOW)).toBe("Merged 5 min ago");
  });

  it("says from when a mark is once GitHub can't be asked", () => {
    expect(staleNote(pull("a", 1, "open"), "offline", NOW)).toBe("Open 40 min ago. Can't reach GitHub now.");
  });
});

describe("fixChecksPrompt", () => {
  it("names the failed checks", () => {
    const failed = pull("a", 154, "failed", { failed: 1, checks: 9, failedNames: ["test"] });
    expect(fixChecksPrompt(failed)).toBe(
      "Checks are failing on https://github.com/deverikk/tenhand/pull/154 (test). Look at the failing check and fix it.",
    );
  });
});

describe("parsePull", () => {
  it("reads links and numbers", () => {
    const here = "deverikk/tenhand";
    expect(parsePull("https://github.com/a/b/pull/7/files", here)).toEqual({ repo: "a/b", number: 7 });
    expect(parsePull(" #154 ", here)).toEqual({ repo: here, number: 154 });
    expect(parsePull("154", here)).toEqual({ repo: here, number: 154 });
    expect(parsePull("a/b#3", here)).toEqual({ repo: "a/b", number: 3 });
  });

  it("refuses anything else", () => {
    expect(parsePull("https://github.com/a/b/issues/7", "a/b")).toBeNull();
    expect(parsePull("fix it", "a/b")).toBeNull();
    expect(parsePull("7", null)).toBeNull();
  });
});
