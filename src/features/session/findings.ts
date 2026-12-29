import { resetText } from "../usage/limits";
import type { CommentSide, ExternalThread, ReviewComment } from "./comments";
import type { ModelOption } from "./protocol";
import { fileName, filesText, isBinary, isGenerated, type ChangedFile, type FileVersions } from "./review";

export type FindingStatus = "open" | "accepted" | "dismissed";

export interface Finding {
  id: number;
  file: string;
  side: CommentSide;
  line: number;
  endLine: number;
  snippet: string;
  title: string;
  detail: string;
  importance: "high" | "medium" | "low";
  status: FindingStatus;
  commentId: number | null;
}

/** What a pull request does, for the person who has to decide on it. */
export interface ReviewSummary {
  does: string;
  start: string;
}

export interface RunningReview {
  startedAt: number;
  files: string[];
  later: string[];
  unfit: string[];
  reading: string | null;
  done: string[];
  usd: number | null;
  /** The pull request's last commit when it was read. */
  head?: string | null;
  summary?: ReviewSummary | null;
}

export interface ReviewOutcome {
  reason: "completed" | "stopped" | "failed" | "limit";
  error: string | null;
  resetsAt: number | null;
  done: string[];
  unread: string[];
  unfit: string[];
  misplaced: number;
  usd: number | null;
  head?: string | null;
  summary?: ReviewSummary | null;
  at: number;
}

export interface ClaudeReviewState {
  running: RunningReview | null;
  outcome: ReviewOutcome | null;
  findings: Finding[];
}

export interface AskClaudeReview {
  sessionId: string;
  path: string;
  base: string | null;
  branch: string | null;
  files: string[];
  lookFor?: string;
  model?: string;
}

export interface Placed {
  line: number;
  endLine: number;
  changed: boolean;
}

const linesOf = (text: string) => text.split(/\r\n|\r|\n/);

/** Where the lines a comment is about are now. Code that is there more than once can't be told apart. */
export function placeNow(finding: Finding, versions: FileVersions | null): Placed {
  const { line, endLine, side, snippet } = finding;
  const here = { line, endLine, changed: false };
  const gone = { line, endLine, changed: true };
  if (!versions) return gone;
  if (versions.tooBig) return here;
  const text = side === "old" ? versions.before : versions.after;
  if (text === null) return gone;
  const lines = linesOf(text);
  const wanted = linesOf(snippet);
  const isAt = (index: number) => wanted.every((one, offset) => lines[index + offset] === one);
  if (isAt(line - 1)) return here;
  const found = lines.flatMap((_, index) => (isAt(index) ? [index + 1] : []));
  return found.length === 1 ? { line: found[0], endLine: found[0] + wanted.length - 1, changed: false } : gone;
}

export const findingKey = (finding: Finding) => `claude-${finding.id}`;

export const findingThread = (finding: Finding, placed: Placed): ExternalThread => ({
  kind: "external",
  key: findingKey(finding),
  side: finding.side,
  line: placed.endLine,
  version: `${placed.line}:${placed.changed}`,
  order: finding.id,
});

export const reviewable = (files: readonly ChangedFile[]) =>
  files.filter((file) => !isGenerated(file) && !isBinary(file));

export function leftToDecide(findings: readonly Finding[]): string {
  const open = findings.filter((finding) => finding.status === "open").length;
  if (open) return `${open} to decide`;
  return findings.length ? "All decided" : "";
}

export function decidedText(finding: Finding, comments: readonly ReviewComment[]): { text: string; undo: boolean } {
  if (finding.status === "dismissed") return { text: "Dismissed", undo: true };
  const status = comments.find((comment) => comment.id === finding.commentId)?.status;
  if (status === "sent") return { text: "Accepted. With the agent", undo: false };
  if (status === "addressed") return { text: "Accepted and addressed", undo: false };
  return { text: "Accepted. Now one of your comments", undo: true };
}

const commentsText = (count: number) => `${count} ${count === 1 ? "comment" : "comments"}`;

export const progressText = (running: RunningReview, comments: number) =>
  `${running.done.length} of ${filesText(running.files.length)} read · ${commentsText(comments)} so far`;

const REASONS: Record<ReviewOutcome["reason"], string> = {
  completed: "The changes are too long for one review.",
  stopped: "You stopped the review.",
  failed: "Claude couldn't finish the review.",
  limit: "The plan limit was reached.",
};

export function unreadText(outcome: ReviewOutcome, now: number): string {
  const reason = outcome.reason === "failed" && outcome.error ? outcome.error : REASONS[outcome.reason];
  return waitsUntil(outcome, now) ? `${reason} It can go on at ${resetText(outcome.resetsAt!, now)}.` : reason;
}

export const waitsUntil = (outcome: ReviewOutcome, now: number) =>
  outcome.reason === "limit" && outcome.resetsAt !== null && outcome.resetsAt > now;

export const unreadTitle = (outcome: ReviewOutcome) =>
  outcome.unread.length
    ? `${filesText(outcome.unread.length)} ${outcome.unread.length === 1 ? "wasn't" : "weren't"} read`
    : "The review stopped early";

export function leftOutTexts({ unfit, misplaced }: ReviewOutcome): string[] {
  return [
    ...(unfit.length
      ? [
          `Too long for Claude, or not text: ${unfit.map(fileName).join(", ")}. Have a look at ${unfit.length === 1 ? "it" : "them"} yourself.`,
        ]
      : []),
    ...(misplaced
      ? [
          `${commentsText(misplaced)} didn't fit any changed line, so ${misplaced === 1 ? "it was" : "they were"} left out.`,
        ]
      : []),
  ];
}

export const foundNothing = ({ outcome, findings, running }: ClaudeReviewState) =>
  !running && outcome?.reason === "completed" && !outcome.unread.length && !findings.length;

export const nothingText = (read: number) =>
  `It read ${read === 1 ? "the 1 file" : `all ${read} files`}. That doesn't mean there's nothing, so have a look yourself.`;

export function endedNotice({ outcome, findings }: ClaudeReviewState): string {
  const open = findings.filter((finding) => finding.status === "open").length;
  const found = open ? `Claude left ${commentsText(open)} to decide on.` : "Claude found nothing to fix.";
  if (!outcome || outcome.reason === "completed") return found;
  return `Claude's review stopped early.${open ? ` It left ${commentsText(open)}.` : ""}`;
}

export function reviewModel(models: readonly ModelOption[], id: string | null): string {
  const row = models.find((model) => model.value === (id ?? "default"));
  const named =
    row?.value === "default"
      ? models.find((model) => model.value !== "default" && model.resolvedModel === row.resolvedModel)
      : row;
  return named?.displayName ?? id ?? "your usual model";
}
