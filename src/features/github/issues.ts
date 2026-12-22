import { timeAgo } from "../session/history";
import { addRows, mergeHead, type Page } from "./paging";

export interface Label {
  name: string;
  color: string;
}

export interface LinkedPull {
  number: number;
  title: string;
  state: "OPEN" | "CLOSED" | "MERGED";
  url: string;
}

export interface Issue {
  number: number;
  title: string;
  url: string;
  closed: boolean;
  stateReason: string | null;
  author: string | null;
  createdAt: string;
  updatedAt: string;
  assignees: string[];
  labels: Label[];
  comments: number;
  linked: LinkedPull[];
}

export interface IssueList {
  viewer: string;
  issues: Issue[];
  /** How many there are on GitHub, loaded or not. */
  total: number;
  next: string | null;
}

export interface IssueComment {
  id: string;
  author: string | null;
  body: string;
  createdAt: string;
}

export interface IssueDetail extends Issue {
  body: string;
  discussion: IssueComment[];
  canClose: boolean;
  canReopen: boolean;
  canComment: boolean;
}

export type IssueFilter = "open" | "assigned";

export const ISSUE_FILTERS: { value: IssueFilter; label: string }[] = [
  { value: "open", label: "Open" },
  { value: "assigned", label: "Assigned to you" },
];

/** `is:closed` anywhere in the filter box asks for closed issues; the rest filters by title or number. */
export function parseIssueQuery(query: string) {
  const words = query.trim().split(/\s+/).filter(Boolean);
  const closed = words.some((word) => word.toLowerCase() === "is:closed");
  const text = words.filter((word) => !/^is:(open|closed)$/i.test(word)).join(" ");
  return { closed, text };
}

export function filterIssues(list: IssueList, filter: IssueFilter, text: string): Issue[] {
  const needle = text.trim().toLowerCase().replace(/^#/, "");
  return list.issues.filter(
    (issue) =>
      (filter !== "assigned" || issue.assignees.includes(list.viewer)) &&
      (!needle || issue.title.toLowerCase().includes(needle) || String(issue.number).startsWith(needle)),
  );
}

/** A new read of the list, keeping a row that newer ones pushed past the end of what was read. */
export const mergeIssues = (before: IssueList, fetched: IssueList): IssueList => {
  const { rows, next } = mergeHead(
    { rows: before.issues, next: before.next },
    { rows: fetched.issues, next: fetched.next },
  );
  return { ...fetched, issues: rows, next };
};

export const addIssues = (list: IssueList, page: Page<Issue>): IssueList => ({
  ...list,
  issues: addRows(list.issues, page.rows),
  total: page.total,
  next: page.next,
});

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/** The short line under an issue in the list, after its number. */
export function issueMeta(issue: Issue): string[] {
  const parts: string[] = [];
  if (issue.closed) parts.push(issue.stateReason === "NOT_PLANNED" ? "Not planned" : "Closed");
  const pull = issue.linked.find((linked) => linked.state === "OPEN") ?? issue.linked[0];
  if (pull) parts.push(`#${pull.number} ${pull.state === "MERGED" ? "merged" : pull.state.toLowerCase()}`);
  if (issue.labels[0]) parts.push(issue.labels[0].name);
  if (issue.comments) parts.push(plural(issue.comments, "comment"));
  return parts;
}

export function openedLine(issue: Issue, now: number) {
  const who = issue.author ?? "Someone";
  const parts = [`${who} opened this ${lower(timeAgo(Date.parse(issue.createdAt), now))}`];
  if (issue.comments) parts.push(plural(issue.comments, "comment"));
  return parts.join(" · ");
}

export const commentedAgo = (comment: Pick<IssueComment, "createdAt">, now: number) =>
  lower(timeAgo(Date.parse(comment.createdAt), now));

/** GitHub's label colour, or a neutral one when it's missing. */
export const labelColor = (label: Label) => (/^[0-9a-f]{6}$/i.test(label.color) ? `#${label.color}` : "var(--text-3)");
