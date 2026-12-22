import { describe, expect, it } from "vitest";
import { filterIssues, issueMeta, openedLine, parseIssueQuery, type Issue, type IssueList } from "./issues";

const issue = (patch: Partial<Issue> = {}): Issue => ({
  number: 57,
  title: "Terminal loses its colors after the window sleeps",
  url: "",
  closed: false,
  stateReason: null,
  author: "jonas",
  createdAt: "2026-12-17T12:00:00Z",
  updatedAt: "2026-12-19T12:00:00Z",
  assignees: [],
  labels: [],
  comments: 0,
  linked: [],
  ...patch,
});

const NOW = Date.parse("2026-12-20T12:00:00Z");

describe("issues", () => {
  it("reads is:closed out of the filter box", () => {
    expect(parseIssueQuery("  terminal is:closed ")).toEqual({ closed: true, text: "terminal" });
    expect(parseIssueQuery("is:open palette")).toEqual({ closed: false, text: "palette" });
    expect(parseIssueQuery("")).toEqual({ closed: false, text: "" });
  });

  it("filters by title, number and who it's assigned to", () => {
    const list: IssueList = {
      viewer: "deverikk",
      total: 2,
      next: null,
      issues: [issue(), issue({ number: 42, title: "Palette can't find old sessions", assignees: ["deverikk"] })],
    };
    expect(filterIssues(list, "open", "palette").map((found) => found.number)).toEqual([42]);
    expect(filterIssues(list, "open", "#5").map((found) => found.number)).toEqual([57]);
    expect(filterIssues(list, "assigned", "").map((found) => found.number)).toEqual([42]);
  });

  it("sums an issue up in one line", () => {
    expect(issueMeta(issue({ labels: [{ name: "bug", color: "c0392b" }], comments: 3 }))).toEqual([
      "bug",
      "3 comments",
    ]);
    expect(
      issueMeta(
        issue({
          closed: true,
          stateReason: "NOT_PLANNED",
          linked: [{ number: 60, title: "", state: "MERGED", url: "" }],
        }),
      ),
    ).toEqual(["Not planned", "#60 merged"]);
    expect(openedLine(issue({ comments: 1 }), NOW)).toBe("jonas opened this 3 d ago · 1 comment");
  });
});
