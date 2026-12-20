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
