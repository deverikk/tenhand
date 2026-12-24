import { invoke } from "@tauri-apps/api/core";
import { createRoot, createSignal } from "solid-js";
import { events, executeCommand } from "../../core";
import { resetText } from "../usage/limits";
import {
  keepFixing,
  sessionFailure,
  sessionLimit,
  sessionPaused,
  sessionStatus,
  stopSession,
  tellSession,
  type SessionSummary,
  type StartInWorktree,
} from "../session";
import {
  checksPrompt,
  commentsPrompt,
  conflictsPrompt,
  decide,
  DEFAULTS,
  failedJobs,
  fixKey,
  heardThreads,
  judge,
  leftToYou,
  newFix,
  noted,
  parseFixes,
  quoted,
  shortSha,
  speakers,
  threadRef,
  withStep,
  type AutoFix,
  type FixSettings,
  type LogStep,
  type Look,
  type Next,
  type Outcome,
  type Stopped,
  type Trying,
} from "./autofix";
import type { OpenedSession } from "../session/feature";
import { sessionOnBranch, type Worktree } from "./branchSession";
import { isWatching, type JobDetail, type JobLog, type PullChecks } from "./checks";
import type { MergeState } from "./merge";
import { asError } from "./paging";
import { explain } from "./pulls";
import { rememberHandoff } from "./threadReplies";
import type { Threads } from "./threads";

const SAVED = "tenhand.github.autofix";
const TICK = 2000;
const LOOK_EVERY = 60_000;
const LOOK_WHILE_RUNNING = 30_000;
const LOOK_WHILE_TRYING = 5 * 60_000;
const QUIET_FOR = 60_000;
const GO_ON =
  "Tenhand was closed while you worked on this. Look at what is already done here, then finish it. The rules from before still hold.";

/** Why nothing is being tried although something is wrong. */
export type Waiting =
  | { kind: "yours"; detail: string; canStart: boolean }
  | { kind: "busy"; sessionId: string }
  | { kind: "trouble"; detail: string };

interface Place {
  head: string;
  uncommitted: number;
  merging: boolean;
  unpushed: number;
}

type FixStep = Extract<Next, { do: "fix" }>;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export const autofix = createRoot(() => {
  const [fixes, setFixes] = createSignal(parseFixes(localStorage.getItem(SAVED)));
  const [waits, setWaits] = createSignal<Record<string, Waiting | undefined>>({});
  const due = new Map<string, number>();
  const busy = new Set<string>();
  const concluding = new Set<string>();
  const answers = new Map<string, string>();
  const quiet = new Map<string, number>();
  let limitedUntil = 0;

  const get = (key: string) => fixes()[key] as AutoFix | undefined;
  const of = (repo: string | null | undefined, number: number) => (repo ? get(fixKey(repo, number)) : undefined);

  function save(fix: AutoFix) {
    const next = { ...fixes(), [fixKey(fix.repo, fix.number)]: fix };
    setFixes(next);
    localStorage.setItem(SAVED, JSON.stringify(next));
    return fix;
  }
  function change(key: string, edit: (fix: AutoFix) => AutoFix) {
    const fix = get(key);
    return fix ? save(edit(fix)) : undefined;
  }
  const wait = (key: string, waiting?: Waiting) => {
    if (waits()[key] !== waiting) setWaits({ ...waits(), [key]: waiting });
  };
  const step = (key: string, mark: LogStep["mark"], text: string, note?: string) =>
    change(key, (fix) => withStep(fix, { at: Date.now(), mark, text, note }));
  const lookSoon = (key: string) => due.set(key, 0);

  const openPull = (fix: AutoFix, tab: "conversation" | "files") => ({
    command: "github.openPull",
    args: { repo: fix.repo, number: fix.number, tab },
  });

  function stopped(key: string, why: Stopped) {
    const fix = change(key, (fix) => ({ ...fix, trying: null, stopped: why }));
    if (!fix) return;
    events.emit("notifications.post", {
      sessionId: why.sessionId ?? null,
      kind: "failed",
      title: `${why.title} · #${fix.number}`,
      body: why.detail,
      urgent: true,
      open: openPull(fix, "conversation"),
      actions: [{ label: "Look", ...openPull(fix, "conversation") }],
    });
  }

  async function read(fix: AutoFix): Promise<Look & { ignored: number }> {
    const { repo, number, watch } = fix;
    const [merge, checks, threads] = await Promise.all([
      invoke<MergeState>("github_merge_state", { repo, number }),
      invoke<PullChecks>("github_pull_checks", { repo, number }),
      watch.comments ? invoke<Threads>("github_review_threads", { repo, number }) : null,
    ]);
    const baseFailures =
      watch.checks && failedJobs(checks).length
        ? await invoke<string[]>("github_branch_failures", { repo, branch: merge.base })
        : [];
    if (!threads) return { merge, checks, baseFailures, threads: [], ignored: 0 };
    const people = speakers(threads.threads, threads.viewer);
    const writers = people.length ? await invoke<string[]>("github_writers", { repo, logins: people }) : [];
    const { heard, ignored } = heardThreads(threads.threads, threads.viewer, writers);
    return { merge, checks, baseFailures, threads: heard, ignored };
  }

  async function look(key: string, force = false) {
    const before = get(key);
    if (!before?.on || busy.has(key) || concluding.has(key)) return;
    busy.add(key);
    due.set(key, Date.now() + LOOK_EVERY);
    try {
      const seen = await read(before);
      const now = Date.now();
      const current = get(key);
      if (!current?.on || concluding.has(key)) return;
      const fix = noted({ ...current, ignored: seen.ignored }, seen, now);
      save(fix);
      if (fix.trying) due.set(key, now + LOOK_WHILE_TRYING);
      else if (isWatching(seen.checks)) due.set(key, now + LOOK_WHILE_RUNNING);
      const next = decide(fix, seen, now);
      if (next.do !== "fix") wait(key);
      if (next.do === "off") finish(key, seen.merge.state === "MERGED");
      else if (next.do === "stop") stopped(key, next.stopped);
      else if (next.do === "nothing" && next.passed) tellPassed(key);
      else if (next.do === "fix") await start(key, next, force);
    } catch (error) {
      const known = asError(error);
      if (known.kind === "rateLimited") limitedUntil = Math.max(limitedUntil, known.until);
      wait(key, { kind: "trouble", detail: explain(error) });
    } finally {
      busy.delete(key);
    }
  }

  function finish(key: string, merged: boolean) {
    step(key, "ok", merged ? "Merged, so fixing is off" : "Closed, so fixing is off");
    void close(key);
  }

  function tellPassed(key: string) {
    const fix = get(key)!;
    if (fix.told || !fix.fixes) return;
    step(key, "ok", "All checks pass");
    const since = Math.max(1, Math.round((Date.now() - (fix.fixingSince ?? Date.now())) / 60_000));
    change(key, (now) => ({ ...now, told: true, fixingSince: null }));
    events.emit("notifications.post", {
      sessionId: null,
      kind: "finished",
      title: `Checks pass on #${fix.number}`,
      body: `Claude fixed ${plural(fix.fixes, "thing")} in ${since} min`,
      urgent: false,
      open: openPull(fix, "conversation"),
      actions: [
        { label: "Review changes", ...openPull(fix, "files") },
        { label: "Merge…", ...openPull(fix, "conversation") },
      ],
    });
  }

  const occupied = (id: string) => sessionStatus(id) !== null || sessionPaused(id);

  async function start(key: string, next: FixStep, force: boolean) {
    const fix = get(key)!;
    const [worktrees, sessions] = await Promise.all([
      executeCommand<Worktree[]>("project.listWorktrees", { repo: fix.project }),
      executeCommand<SessionSummary[]>("session.list"),
    ]);
    const kept = sessions.filter((session) => session.archivedAt === null);
    const found = worktrees.find((tree) => tree.branch === fix.head && !tree.missing);
    const session = found && sessionOnBranch(fix.head, [found], kept);
    if (session && occupied(session.id)) return wait(key, { kind: "busy", sessionId: session.id });
    const worktree =
      found?.path ??
      (await executeCommand<{ path: string }>("project.checkoutWorktree", { repo: fix.project, branch: fix.head }))
        .path;

    const place = await invoke<Place>("fix_place", { path: worktree, branch: fix.head });
    if (place.merging) {
      return wait(key, { kind: "yours", detail: "Fixing waits until the merge here is finished", canStart: false });
    }
    if ((place.uncommitted || place.unpushed) && !force) {
      return wait(key, { kind: "yours", detail: "Fixing waits until you've pushed or committed", canStart: true });
    }
    if (place.head !== fix.headSha && !place.unpushed) return wait(key);

    const nonce = crypto.randomUUID().replaceAll("-", "").slice(0, 12);
    const count = Math.max(...next.problem.keys.map((name) => fix.attempts[name] ?? 0)) + 1;
    const tag = next.threads.length
      ? rememberHandoff(
          fix.repo,
          fix.number,
          next.threads.map((thread) => thread.id),
        )
      : undefined;
    const prompt = await promptFor(fix, next, count, nonce, tag);
    const sessionId = session?.id ?? crypto.randomUUID();
    const costBefore = await invoke<number>("session_cost", { sessionId });
    if (!get(key)?.on || (session && occupied(session.id))) return;

    wait(key);
    const trying: Trying = {
      ...next.problem,
      try: count,
      sessionId,
      worktree,
      before: place.head,
      costBefore,
      startedAt: Date.now(),
      threads: next.threads.map(threadRef),
      tag,
    };
    change(key, (now) => ({
      ...now,
      trying,
      sessionId,
      told: false,
      fixingSince: now.fixingSince ?? Date.now(),
      attempts: { ...now.attempts, ...Object.fromEntries(trying.keys.map((name) => [name, count])) },
    }));
    if (count === 1) step(key, "bad", problemLine(next));
    const fixing = { budget: Math.max(0.01, fix.budget - fix.spent) };
    try {
      if (session) await tellSession(sessionId, prompt, null, fixing);
      else {
        await executeCommand("session.startInWorktree", {
          sessionId,
          repo: fix.project,
          branch: fix.head,
          startFrom: fix.base,
          prompt,
          runSetupScript: !found,
          checkout: true,
          fixing,
        } satisfies StartInWorktree);
      }
    } catch (error) {
      if (get(key)?.trying?.sessionId !== sessionId) return;
      stopped(key, {
        why: "error",
        title: "Claude couldn't start",
        detail: error instanceof Error ? error.message : String(error),
        keys: trying.keys,
        sessionId,
      });
    }
  }

  const problemLine = ({ problem }: FixStep) => {
    if (problem.kind === "conflicts") return problem.label;
    if (problem.kind === "comments") return `${problem.label} to handle`;
    return `${problem.label} failed`;
  };

  async function promptFor(fix: AutoFix, next: FixStep, count: number, nonce: string, tag?: string) {
    if (next.problem.kind === "conflicts") return conflictsPrompt(fix, count);
    if (next.problem.kind === "comments") return commentsPrompt(fix, next.threads, tag!, nonce);
    const reports = await Promise.all(
      next.jobs.slice(0, 4).map(async (failed) => {
        const { id } = failed.job;
        if (id === null) return { ...failed, detail: null, log: null };
        const [detail, log] = await Promise.all([
          invoke<JobDetail>("github_job", { repo: fix.repo, id }).catch(() => null),
          invoke<JobLog | null>("github_job_log", { repo: fix.repo, id }).catch(() => null),
        ]);
        return { ...failed, detail, log };
      }),
    );
    return checksPrompt(fix, reports, count, nonce);
  }

  async function conclude(key: string, ended: { reason: "completed" | "failed"; detail?: string }) {
    const trying = get(key)?.trying;
    if (!trying || concluding.has(key)) return;
    concluding.add(key);
    quiet.set(trying.sessionId, Date.now());
    const answer = answers.get(trying.sessionId) ?? "";
    answers.delete(trying.sessionId);
    try {
      const cost = await invoke<number>("session_cost", { sessionId: trying.sessionId });
      const said = quoted(answer);
      const fix = change(key, (now) => ({
        ...now,
        said,
        spent: now.spent + Math.max(0, cost - trying.costBefore),
        trying: { ...trying, costBefore: Math.max(cost, trying.costBefore) },
      }))!;
      const outcome = await invoke<Outcome>("fix_outcome", {
        path: trying.worktree,
        branch: fix.head,
        before: trying.before,
        base: fix.base,
      });
      if (get(key)?.trying?.sessionId !== trying.sessionId) return;
      const verdict = judge(fix, trying, ended, outcome, said);
      if (typeof verdict === "object") {
        step(key, "note", trying.label, outcome.commits ? "Not pushed" : "No change");
        return stopped(key, verdict);
      }
      if (verdict === "push") await publish(key, trying.worktree, outcome.head, outcome.subject);
      change(key, (now) => ({ ...now, trying: null, ...settled(now, trying, answer, verdict, outcome.head) }));
      if (verdict === "handled") step(key, "note", trying.label, "Left to you");
    } catch (error) {
      stopped(key, {
        why: "error",
        title: "The fix couldn't be pushed",
        detail: pushProblem(error),
        keys: trying.keys,
        sessionId: trying.sessionId,
      });
    } finally {
      concluding.delete(key);
      due.set(key, Date.now() + 5000);
    }
  }

  async function publish(key: string, worktree: string, sha: string, subject: string) {
    const fix = get(key)!;
    await invoke("fix_push", { path: worktree, branch: fix.head, sha });
    change(key, (now) =>
      withStep(
        {
          ...now,
          replaced: [...now.replaced, now.headSha].slice(-20),
          headSha: sha,
          pushedAt: Date.now(),
          fixes: now.fixes + 1,
        },
        { at: Date.now(), mark: "fix", text: subject, note: `Pushed ${shortSha(sha)}` },
      ),
    );
  }

  function settled(fix: AutoFix, trying: Trying, answer: string, verdict: "push" | "handled", sha: string) {
    if (trying.kind !== "comments") return {};
    const left = leftToYou(answer, trying.tag ?? "");
    const ids = new Set(trying.threads.map((thread) => thread.id));
    return {
      handled: [...fix.handled, ...trying.threads.map((thread) => thread.comment)].slice(-200),
      answered: [
        ...fix.answered.filter((thread) => !ids.has(thread.id)),
        ...trying.threads.map((thread, index) => ({
          ...thread,
          sha: verdict === "push" && !left.has(index + 1) ? sha : null,
        })),
      ],
    };
  }

  const pushProblem = (error: unknown) => {
    const known = error as { kind?: string; text?: string } | null;
    if (known?.kind === "behind") return "The branch on GitHub has newer commits";
    if (known?.kind === "protected") return "The branch is protected";
    if (known?.kind === "denied") return "Your account can't push to it";
    if (known?.kind === "unreachable") return "GitHub can't be reached";
    return known?.text ?? (error instanceof Error ? error.message : String(error));
  };

  const keyOf = (sessionId: string) => Object.keys(fixes()).find((key) => fixes()[key].trying?.sessionId === sessionId);

  /** Goes on with a try that was under way when Tenhand was closed. */
  async function pickUp(key: string) {
    const fix = get(key)!;
    const trying = fix.trying!;
    if (occupied(trying.sessionId)) return;
    try {
      const session = await executeCommand<OpenedSession>("session.open", { sessionId: trying.sessionId });
      if (occupied(trying.sessionId)) return;
      if (!session.cutOff && session.outcome !== "failed") return await conclude(key, { reason: "completed" });
      const budget = Math.max(0.01, fix.budget - fix.spent);
      await tellSession(trying.sessionId, GO_ON, null, { budget });
    } catch (error) {
      stopped(key, {
        why: "error",
        title: "Claude couldn't go on",
        detail: error instanceof Error ? error.message : String(error),
        keys: trying.keys,
        sessionId: trying.sessionId,
      });
    }
  }

  function run() {
    keepFixing((sessionId) => {
      const fix = get(keyOf(sessionId) ?? "");
      return fix && { budget: Math.max(0.01, fix.budget - fix.spent) };
    });
    const heard = events.on("sidecar.event", ({ payload: event }) => {
      if (event.type === "session.message") {
        const { sessionId, message } = event.payload;
        if (message.type === "result" && message.subtype === "success" && keyOf(sessionId)) {
          answers.set(sessionId, message.result);
        }
      } else if (event.type === "session.ended") {
        const { sessionId, reason, error } = event.payload;
        const key = keyOf(sessionId);
        if (!key) return;
        quiet.set(sessionId, Date.now());
        if (sessionPaused(sessionId) || (reason === "completed" && sessionStatus(sessionId))) return;
        if (reason === "stopped") return void turnOff(key);
        if (reason === "limit") {
          // It goes on by itself when the limit was raised meanwhile.
          if (sessionStatus(sessionId) === "running") return;
          return void conclude(key, { reason: "failed", detail: "The session has reached its spending limit" });
        }
        void conclude(key, { reason, detail: sessionFailure(sessionId) ?? error });
      } else if (event.type === "sidecar.exited") {
        for (const [key, fix] of Object.entries(fixes())) {
          if (fix.trying) void conclude(key, { reason: "failed", detail: "The helper process closed" });
        }
      }
    });
    for (const [key, fix] of Object.entries(fixes())) if (fix.trying) void pickUp(key);
    const timer = setInterval(() => {
      const now = Date.now();
      if (now < limitedUntil) return;
      for (const [key, fix] of Object.entries(fixes())) {
        if (fix.on && !busy.has(key) && now >= (due.get(key) ?? 0)) void look(key);
      }
    }, TICK);
    return () => {
      clearInterval(timer);
      heard.dispose();
      keepFixing(() => undefined);
    };
  }

  function turnOff(key: string) {
    change(key, (fix) => ({ ...fix, on: false, trying: null, stopped: null, told: false }));
    wait(key);
  }

  /** Turns it off, and stops the try that is under way. */
  async function close(key: string) {
    const session = get(key)?.trying?.sessionId;
    turnOff(key);
    if (session) await stopSession(session);
  }

  return {
    of,
    run,
    wait: (key: string) => waits()[key],
    /** Whether a session's messages about itself would only repeat what is told about the pull request. */
    speaksFor: (sessionId: string) =>
      keyOf(sessionId) !== undefined || Date.now() - (quiet.get(sessionId) ?? 0) < QUIET_FOR,
    limit: (sessionId: string) => {
      const limit = sessionPaused(sessionId) ? sessionLimit(sessionId) : null;
      return limit && `Goes on by itself at ${resetText(limit.until, Date.now())}`;
    },
    turnOn(pull: Parameters<typeof newFix>[0]) {
      const key = fixKey(pull.repo, pull.number);
      const fix = get(key) ?? newFix(pull);
      save({ ...fix, ...pull, on: true, attempts: {}, stopped: null, trying: null, told: false, fixes: 0 });
      lookSoon(key);
    },
    turnOff: close,
    setUp(pull: Parameters<typeof newFix>[0], settings: Partial<FixSettings>) {
      const key = fixKey(pull.repo, pull.number);
      save({ ...(get(key) ?? newFix(pull)), ...settings });
      lookSoon(key);
    },
    lookAgain: (key: string) => look(key),
    /** Starts even though the worktree has changes of yours. */
    fixNow: (key: string) => look(key, true),
    /** Lets Claude go on after it stopped, with as many tries, or as much money, as before. */
    goOn(key: string) {
      change(key, (fix) => {
        const keys = new Set(fix.stopped?.keys);
        const attempts = Object.fromEntries(Object.entries(fix.attempts).filter(([name]) => !keys.has(name)));
        const more = fix.stopped?.why === "budget" ? { budget: fix.budget + DEFAULTS.budget } : {};
        return { ...fix, ...more, attempts, stopped: null };
      });
      lookSoon(key);
    },
    async publishReady(key: string) {
      const ready = get(key)?.stopped?.ready;
      if (!ready) return;
      const outcome = await invoke<Outcome>("fix_outcome", {
        path: ready.worktree,
        branch: get(key)!.head,
        before: get(key)!.headSha,
        base: get(key)!.base,
      });
      if (outcome.head !== ready.sha) throw new Error("The branch here has changed since. Push it yourself.");
      await publish(key, ready.worktree, ready.sha, outcome.subject).catch((error) => {
        throw new Error(pushProblem(error));
      });
      change(key, (fix) => ({ ...fix, stopped: null }));
      lookSoon(key);
    },
    putAway(key: string, thread: string) {
      change(key, (fix) => ({ ...fix, answered: fix.answered.filter((one) => one.id !== thread) }));
    },
  };
});
