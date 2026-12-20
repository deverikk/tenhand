export type CheckState = "passed" | "failed" | "running" | "queued" | "skipped" | "cancelled" | "neutral";

export interface Job {
  id: number | null;
  name: string;
  state: CheckState;
  startedAt: string | null;
  completedAt: string | null;
  url: string | null;
  required: boolean;
}

export interface Workflow {
  name: string;
  runId: number | null;
  event: string | null;
  jobs: Job[];
}

export interface PullChecks {
  sha: string;
  workflows: Workflow[];
}

export interface Step {
  name: string;
  state: CheckState;
  startedAt: string | null;
  completedAt: string | null;
}

export interface JobDetail {
  attempt: number;
  runner: string | null;
  steps: Step[];
  notes: string[];
}

export interface LogLine {
  text: string;
  kind: "err" | "group" | "dim" | "";
}

export interface JobLog {
  steps: LogLine[][];
  cut: boolean;
}

export const jobKey = (workflow: Workflow, job: Job) => `${workflow.name}/${job.name}`;

const jobsOf = (checks: PullChecks) => checks.workflows.flatMap((workflow) => workflow.jobs);

const isPending = (state: CheckState) => state === "running" || state === "queued";

export const isWatching = (checks: PullChecks) => jobsOf(checks).some((job) => isPending(job.state));

/** Skipped jobs don't count towards the total. */
export function tally(checks: PullChecks) {
  const counted = jobsOf(checks).filter((job) => job.state !== "skipped");
  return {
    passed: counted.filter((job) => job.state === "passed" || job.state === "neutral").length,
    counted: counted.length,
  };
}

export function overall(checks: PullChecks): CheckState | null {
  const states = jobsOf(checks).map((job) => job.state);
  if (states.some((state) => state === "failed")) return "failed";
  if (states.some(isPending)) return "running";
  if (states.some((state) => state === "cancelled")) return "cancelled";
  if (states.some((state) => state === "passed" || state === "neutral")) return "passed";
  return states.length ? "skipped" : null;
}

/** The failed job first, then a running one, then the first. */
export function firstToShow(checks: PullChecks) {
  const pairs = checks.workflows.flatMap((workflow) => workflow.jobs.map((job) => ({ workflow, job })));
  const pick =
    pairs.find(({ job }) => job.state === "failed") ?? pairs.find(({ job }) => isPending(job.state)) ?? pairs[0];
  return pick && jobKey(pick.workflow, pick.job);
}

export function elapsed(startedAt: string | null, completedAt: string | null, now: number) {
  if (!startedAt) return null;
  const end = completedAt ? Date.parse(completedAt) : now;
  const seconds = Math.max(0, Math.round((end - Date.parse(startedAt)) / 1000));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} m ${String(seconds % 60).padStart(2, "0")} s`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} m`;
}

export function timeOf(run: { state: CheckState; startedAt: string | null; completedAt: string | null }, now: number) {
  if (run.state === "skipped") return "skipped";
  if (run.state === "queued") return "queued";
  return elapsed(run.startedAt, run.completedAt, now) ?? "";
}

export const eventLabel = (event: string | null) => (event ? `on ${event.replaceAll("_", " ")}` : null);

const PHRASE: Record<CheckState, [string, boolean]> = {
  passed: ["Passed in", true],
  failed: ["Failed after", true],
  running: ["Running for", true],
  queued: ["Queued", false],
  skipped: ["Skipped", false],
  cancelled: ["Cancelled after", true],
  neutral: ["Finished in", true],
};

/** "Failed after 3 m 41 s · attempt 1 · windows-latest" */
export function jobLine(job: Job, detail: JobDetail | undefined, now: number) {
  const [phrase, timed] = PHRASE[job.state];
  const took = timed ? elapsed(job.startedAt, job.completedAt, now) : null;
  const parts = [took ? `${phrase} ${took}` : phrase.replace(/ (in|after|for)$/, "")];
  if (detail) parts.push(`attempt ${detail.attempt}`);
  if (detail?.runner) parts.push(detail.runner);
  return parts.join(" · ");
}

/** The Actions runs that have a failed job, which is what GitHub re-runs. */
export const failedRuns = (checks: PullChecks) =>
  checks.workflows
    .filter((workflow) => workflow.runId != null && workflow.jobs.some((job) => job.state === "failed"))
    .map((workflow) => workflow.runId!);

export const isDone = (state: CheckState) => !isPending(state);

export const firstFailedStep = (detail: JobDetail) => detail.steps.findIndex((step) => step.state === "failed");

/** The whole log as plain text, a step header before each step's lines. */
export const logText = (detail: JobDetail, log: JobLog) =>
  log.steps
    .map((lines, index) => [`## ${detail.steps[index]?.name ?? "Log"}`, ...lines.map((line) => line.text)].join("\n"))
    .join("\n\n");

const EXCERPT_MAX = 40;
const CONTEXT = 3;
const isExitLine = (text: string) => /^Process completed with exit code \d+\.?$/.test(text.trim());

/** The error lines with a little context around each, or the end of the log when nothing is marked. */
export function errorExcerpt(lines: LogLine[]) {
  const errors = lines.flatMap((line, index) => (line.kind === "err" ? [index] : []));
  if (!errors.length) return lines.slice(-30).map((line) => line.text);
  const kept: string[] = [];
  let shownTo = -1;
  for (const at of errors) {
    const from = Math.max(at - CONTEXT, shownTo + 1);
    if (from > shownTo + 1 && kept.length) kept.push("…");
    for (let index = from; index <= Math.min(at + CONTEXT, lines.length - 1); index++) kept.push(lines[index].text);
    shownTo = Math.max(shownTo, at + CONTEXT);
    if (kept.length >= EXCERPT_MAX) break;
  }
  return kept.slice(0, EXCERPT_MAX);
}

const failedLines = (detail: JobDetail, log: JobLog | null | undefined) => {
  const step = firstFailedStep(detail);
  return log ? ((step >= 0 ? log.steps[step] : log.steps.flat()) ?? []) : [];
};

/** "Run npm test failed" and the first error line worth reading. */
export function failureSummary(detail: JobDetail, log: JobLog | null | undefined) {
  const step = detail.steps[firstFailedStep(detail)];
  const errors = failedLines(detail, log).filter((line) => line.kind === "err" && line.text.trim());
  const telling = errors.find((line) => !isExitLine(line.text)) ?? errors[0];
  return {
    title: step ? `${step.name} failed` : "This job failed",
    line: telling?.text.trim() ?? detail.notes[0] ?? null,
  };
}

export interface FixContext {
  number: number;
  title: string;
  branch: string;
  workflow: string;
  job: Job;
  detail: JobDetail;
  log: JobLog | null | undefined;
}

/** What Claude is asked, written out so you can read and change it before sending. */
export function fixPrompt(context: FixContext) {
  const step = context.detail.steps[firstFailedStep(context.detail)];
  const lines = failedLines(context.detail, context.log);
  const parts = [
    `CI failed on pull request #${context.number}, “${context.title}” (branch ${context.branch}).`,
    [
      `Job: ${context.job.name} in ${context.workflow}`,
      step ? `Failed step: ${step.name}` : null,
      context.job.url ? `Log: ${context.job.url}` : null,
    ]
      .filter(Boolean)
      .join("\n"),
  ];
  if (lines.length) parts.push(["```", ...errorExcerpt(lines), "```"].join("\n"));
  else if (context.detail.notes.length) parts.push(`GitHub says: ${context.detail.notes.join(" ")}`);
  parts.push("Find the cause and fix it on this branch, then commit. Don't push; I'll review the change first.");
  return parts.join("\n\n");
}

/** The first file of the pull request named around the error lines. */
export function fileInErrors(lines: LogLine[], files: string[]) {
  if (!lines.some((line) => line.kind === "err")) return undefined;
  const errors = errorExcerpt(lines);
  const name = (path: string) => path.slice(path.lastIndexOf("/") + 1);
  return (
    files.find((path) => errors.some((text) => text.includes(path))) ??
    files.find((path) => name(path).length > 3 && errors.some((text) => text.includes(name(path))))
  );
}
