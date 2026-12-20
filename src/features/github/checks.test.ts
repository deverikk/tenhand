import { describe, expect, it } from "vitest";
import {
  elapsed,
  errorExcerpt,
  failureSummary,
  fileInErrors,
  fixPrompt,
  failedRuns,
  firstFailedStep,
  logText,
  eventLabel,
  firstToShow,
  isWatching,
  jobLine,
  overall,
  tally,
  timeOf,
  type CheckState,
  type Job,
  type PullChecks,
} from "./checks";

const job = (name: string, state: CheckState, patch: Partial<Job> = {}): Job => ({
  id: 1,
  name,
  state,
  startedAt: "2026-12-20T10:00:00Z",
  completedAt: "2026-12-20T10:03:41Z",
  url: null,
  required: false,
  ...patch,
});

const checks = (...jobs: Job[]): PullChecks => ({
  sha: "a3f9c21",
  workflows: [
    { name: "CI", runId: 41, event: "push", jobs: jobs.slice(0, 2) },
    { name: "Build", runId: 42, event: "push", jobs: jobs.slice(2) },
  ],
});

describe("tally and overall", () => {
  it("leaves skipped jobs out of the count", () => {
    const all = checks(job("lint", "passed"), job("test", "failed"), job("build", "passed"), job("sign", "skipped"));
    expect(tally(all)).toEqual({ passed: 2, counted: 3 });
    expect(overall(all)).toBe("failed");
  });

  it("says running while any job waits, and nothing without jobs", () => {
    const busy = checks(job("lint", "passed"), job("test", "queued"));
    expect(overall(busy)).toBe("running");
    expect(isWatching(busy)).toBe(true);
    expect(isWatching(checks(job("lint", "passed")))).toBe(false);
    expect(overall({ sha: "x", workflows: [] })).toBeNull();
  });
});

describe("firstToShow", () => {
  it("picks a failed job, then a running one, then the first", () => {
    expect(firstToShow(checks(job("lint", "passed"), job("test", "passed"), job("build", "failed")))).toBe(
      "Build/build",
    );
    expect(firstToShow(checks(job("lint", "passed"), job("test", "running")))).toBe("CI/test");
    expect(firstToShow(checks(job("lint", "passed")))).toBe("CI/lint");
    expect(firstToShow({ sha: "x", workflows: [] })).toBeUndefined();
  });
});

describe("times", () => {
  const NOW = Date.parse("2026-12-20T10:01:05Z");

  it("writes seconds, minutes and hours", () => {
    expect(elapsed("2026-12-20T10:00:00Z", "2026-12-20T10:00:38Z", NOW)).toBe("38 s");
    expect(elapsed("2026-12-20T10:00:00Z", "2026-12-20T10:02:05Z", NOW)).toBe("2 m 05 s");
    expect(elapsed("2026-12-20T10:00:00Z", "2026-12-20T11:04:00Z", NOW)).toBe("1 h 4 m");
    expect(elapsed("2026-12-20T10:00:00Z", null, NOW)).toBe("1 m 05 s");
    expect(elapsed(null, null, NOW)).toBeNull();
  });

  it("names skipped and queued jobs instead of timing them", () => {
    expect(timeOf(job("sign", "skipped"), NOW)).toBe("skipped");
    expect(timeOf(job("test", "queued", { startedAt: null, completedAt: null }), NOW)).toBe("queued");
  });

  it("words the trigger", () => {
    expect(eventLabel("pull_request")).toBe("on pull request");
    expect(eventLabel(null)).toBeNull();
  });
});

describe("jobLine", () => {
  it("says how it ended, the attempt and the runner", () => {
    const detail = { attempt: 1, runner: "windows-latest", steps: [], notes: [] };
    expect(jobLine(job("test", "failed"), detail, 0)).toBe("Failed after 3 m 41 s · attempt 1 · windows-latest");
    expect(jobLine(job("lint", "passed"), undefined, 0)).toBe("Passed in 3 m 41 s");
    expect(jobLine(job("test", "queued", { startedAt: null }), undefined, 0)).toBe("Queued");
    expect(jobLine(job("test", "failed", { startedAt: null }), undefined, 0)).toBe("Failed");
  });
});

describe("re-run and logs", () => {
  it("re-runs only the runs with a failed job", () => {
    expect(failedRuns(checks(job("lint", "passed"), job("test", "failed"), job("build", "passed")))).toEqual([41]);
    const statuses: PullChecks = {
      sha: "x",
      workflows: [{ name: "Statuses", runId: null, event: null, jobs: [job("ci/legacy", "failed")] }],
    };
    expect(failedRuns(statuses)).toEqual([]);
  });

  it("finds the failed step and writes the log out", () => {
    const step = (name: string, state: CheckState) => ({ name, state, startedAt: null, completedAt: null });
    const detail = {
      attempt: 1,
      runner: null,
      steps: [step("Set up job", "passed"), step("Run npm test", "failed")],
      notes: [],
    };
    expect(firstFailedStep(detail)).toBe(1);
    const log = {
      cut: false,
      steps: [[{ text: "ready", kind: "" as const }], [{ text: "× broke", kind: "err" as const }]],
    };
    expect(logText(detail, log)).toBe("## Set up job\nready\n\n## Run npm test\n× broke");
  });
});

describe("handing a failure to Claude", () => {
  const line = (text: string, kind: "err" | "" = "") => ({ text, kind });
  const step = (name: string, state: CheckState) => ({ name, state, startedAt: null, completedAt: null });
  const detail = {
    attempt: 1,
    runner: "windows-latest",
    steps: [step("Set up job", "passed"), step("Run npm test", "failed")],
    notes: [],
  };
  const testLines = [
    ...Array.from({ length: 10 }, (_, n) => line(` ✓ test ${n}`)),
    line(" ❯ src/features/search/normalize.test.ts (5 tests | 1 failed)"),
    line("   × folds accents so café matches cafe", "err"),
    line(""),
    line(" AssertionError: expected 'café' to equal 'cafe'", "err"),
    line("   ❯ normalize.test.ts:18:32"),
    ...Array.from({ length: 10 }, (_, n) => line(` summary ${n}`)),
    line("Process completed with exit code 1.", "err"),
  ];
  const log = { cut: false, steps: [[line("ready")], testLines] };

  it("keeps the errors with a little context", () => {
    expect(errorExcerpt(testLines)).toEqual([
      " ✓ test 8",
      " ✓ test 9",
      " ❯ src/features/search/normalize.test.ts (5 tests | 1 failed)",
      "   × folds accents so café matches cafe",
      "",
      " AssertionError: expected 'café' to equal 'cafe'",
      "   ❯ normalize.test.ts:18:32",
      " summary 0",
      " summary 1",
      "…",
      " summary 7",
      " summary 8",
      " summary 9",
      "Process completed with exit code 1.",
    ]);
    expect(errorExcerpt([line("a"), line("b")])).toEqual(["a", "b"]);
  });

  it("sums up the failure, skipping the exit code line", () => {
    expect(failureSummary(detail, log)).toEqual({
      title: "Run npm test failed",
      line: "× folds accents so café matches cafe",
    });
    const never = { ...detail, steps: [], notes: ["The job was not started"] };
    expect(failureSummary(never, null)).toEqual({ title: "This job failed", line: "The job was not started" });
  });

  it("writes what Claude is asked", () => {
    const prompt = fixPrompt({
      number: 112,
      title: "Search sessions by title",
      branch: "feat/search",
      workflow: "CI",
      job: job("test / windows", "failed", { url: "https://github.com/a/b/actions/runs/1/job/4" }),
      detail,
      log,
    });
    expect(prompt).toContain("CI failed on pull request #112, “Search sessions by title” (branch feat/search).");
    expect(prompt).toContain(
      "Job: test / windows in CI\nFailed step: Run npm test\nLog: https://github.com/a/b/actions/runs/1/job/4",
    );
    expect(prompt).toContain("```\n ✓ test 8\n");
    expect(prompt).toContain(" AssertionError: expected 'café' to equal 'cafe'");
    expect(prompt.endsWith("Don't push; I'll review the change first.")).toBe(true);
    const never = fixPrompt({
      number: 1,
      title: "t",
      branch: "b",
      workflow: "CI",
      job: job("rust", "failed"),
      detail: { ...detail, steps: [], notes: ["Not started."] },
      log: null,
    });
    expect(never).toContain("GitHub says: Not started.");
  });

  it("finds the file the errors name", () => {
    const files = ["src/features/search/index.ts", "src/features/search/normalize.test.ts"];
    expect(fileInErrors(testLines, files)).toBe("src/features/search/normalize.test.ts");
    expect(fileInErrors([line("boom", "err")], files)).toBeUndefined();
  });
});
