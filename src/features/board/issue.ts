import { createSignal } from "solid-js";
import { branchFromMessage } from "../session";

export interface IssueToStart {
  number: number;
  title: string;
  body: string;
  discussion: { author: string | null; body: string }[];
}

const MAX_TASK = 4000;

/** The issue the start dialog is open for. */
export const [startingIssue, setStartingIssue] = createSignal<IssueToStart | null>(null);

export function taskFromIssue(issue: IssueToStart): string {
  const parts = [`${issue.title} (#${issue.number})`, issue.body.trim()];
  for (const comment of issue.discussion) {
    if (comment.body.trim()) parts.push(`Comment from ${comment.author ?? "someone"}:\n${comment.body.trim()}`);
  }
  const task = parts.filter(Boolean).join("\n\n");
  return task.length > MAX_TASK ? `${task.slice(0, MAX_TASK).trimEnd()}…` : task;
}

export function branchForIssue(issue: Pick<IssueToStart, "number" | "title">): string {
  const made = branchFromMessage(issue.title);
  const slash = made.indexOf("/");
  return slash > 0 ? `${made.slice(0, slash)}/${issue.number}-${made.slice(slash + 1)}` : `fix/${issue.number}`;
}

/** A pull request from an issue's card closes that issue when it merges. */
export function withFixes(body: string, issue: number | null): string {
  if (issue === null || new RegExp(`\\b(fix(es|ed)?|close[sd]?|resolve[sd]?) #${issue}\\b`, "i").test(body)) {
    return body;
  }
  return `${body.trimEnd()}\n\nFixes #${issue}`.trimStart();
}
