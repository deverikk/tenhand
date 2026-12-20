import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  createEffect,
  createMemo,
  createResource,
  createSignal,
  For,
  Match,
  on,
  onCleanup,
  onMount,
  Show,
  Switch,
} from "solid-js";
import { EmptyState } from "../../ui/EmptyState";
import { Busy, LoadNote, Skeleton } from "../../ui/Loading";
import { Spinner } from "../../ui/Spinner";
import { currentProject } from "../session";
import {
  eventLabel,
  failureSummary,
  fileInErrors,
  firstFailedStep,
  firstToShow,
  isDone,
  isWatching,
  jobKey,
  fixPrompt,
  jobLine,
  logText,
  timeOf,
  type CheckState,
  type Job,
  type JobDetail,
  type JobLog,
  type LogLine,
  type PullChecks as Checks,
} from "./checks";
import { ChevronIcon, ExternalIcon, FailedIcon, PassedIcon, QueuedIcon, SkippedIcon } from "./icons";
import { fixWithClaude } from "./fixWithClaude";
import { explain } from "./pulls";
import "./PullChecks.css";

export function CheckIcon(props: { state: CheckState | null }) {
  return (
    <span class={`ck-state ck-${props.state ?? "skipped"}`}>
      <Switch fallback={<SkippedIcon />}>
        <Match when={props.state === "passed" || props.state === "neutral"}>
          <PassedIcon />
        </Match>
        <Match when={props.state === "failed"}>
          <FailedIcon />
        </Match>
        <Match when={props.state === "running"}>
          <Spinner />
        </Match>
        <Match when={props.state === "queued"}>
          <QueuedIcon />
        </Match>
      </Switch>
    </span>
  );
}

const SHOWN_LINES = 400;

function StepLog(props: { lines: LogLine[] }) {
  const [all, setAll] = createSignal(false);
  const hidden = () => (all() ? 0 : Math.max(0, props.lines.length - SHOWN_LINES));
  let root: HTMLDivElement | undefined;
  onMount(() => requestAnimationFrame(() => root?.querySelector(".ck-line.err")?.scrollIntoView({ block: "center" })));
  return (
    <Show when={props.lines.length} fallback={<p class="ck-log-quiet">No output.</p>}>
      <div class="ck-log" role="log" ref={root}>
        <Show when={hidden()}>
          <button type="button" class="ck-log-more" onClick={() => setAll(true)}>
            Show {hidden().toLocaleString()} earlier lines
          </button>
        </Show>
        <For each={props.lines.slice(hidden())}>
          {(line, index) => (
            <div class={`ck-line ${line.kind}`}>
              <span class="ck-no">{hidden() + index() + 1}</span>
              <span class="ck-tx">{line.text}</span>
            </div>
          )}
        </For>
      </div>
    </Show>
  );
}

const open = (url: string) => void openUrl(url).catch((error) => console.error("[github] could not open", error));

export interface PullRef {
  number: number;
  title: string;
  head: string;
}

export function PullChecks(props: {
  repo: string;
  pull: PullRef;
  files: string[];
  checks: Checks | undefined;
  error: unknown;
  onRetry: () => void;
  onShowFile: (path: string) => void;
}) {
  const [picked, setPicked] = createSignal<string>();
  const [now, setNow] = createSignal(Date.now());

  createEffect(() => {
    if (!props.checks || !isWatching(props.checks)) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    onCleanup(() => clearInterval(timer));
  });

  const current = createMemo(() => {
    const checks = props.checks;
    if (!checks) return undefined;
    const pairs = checks.workflows.flatMap((workflow) => workflow.jobs.map((job) => ({ workflow, job })));
    const key = picked();
    return (
      pairs.find(({ workflow, job }) => jobKey(workflow, job) === key) ??
      pairs.find(({ workflow, job }) => jobKey(workflow, job) === firstToShow(checks))
    );
  });

  const [detail, { refetch }] = createResource(
    () => {
      const shown = current();
      return shown?.job.id != null ? { repo: props.repo, id: shown.job.id, checks: props.checks } : null;
    },
    ({ repo, id }) => invoke<JobDetail>("github_job", { repo, id }),
  );
  const shownDetail = () => (detail.state === "ready" || detail.state === "refreshing" ? detail.latest : undefined);

  const [openSteps, setOpenSteps] = createSignal(new Set<number>());
  const [wanted, setWanted] = createSignal(new Set<number>());
  let openedFor: number | null = null;
  createEffect(() => {
    const id = current()?.job.id;
    const full = shownDetail();
    if (id == null || !full || id === openedFor) return;
    openedFor = id;
    const failed = firstFailedStep(full);
    setOpenSteps(new Set(failed >= 0 ? [failed] : []));
    if (failed >= 0) setWanted((ids) => new Set(ids).add(id));
  });
  const toggle = (index: number) => {
    const id = current()?.job.id;
    if (id != null) setWanted((ids) => new Set(ids).add(id));
    setOpenSteps((steps) => {
      const next = new Set(steps);
      if (!next.delete(index)) next.add(index);
      return next;
    });
  };

  const logKey = createMemo(
    () => {
      const job = current()?.job;
      return job?.id != null && isDone(job.state) && wanted().has(job.id)
        ? { repo: props.repo, id: job.id, completedAt: job.completedAt }
        : null;
    },
    null,
    { equals: (a, b) => a?.id === b?.id && a?.repo === b?.repo && a?.completedAt === b?.completedAt },
  );
  const [log, { refetch: refetchLog }] = createResource(logKey, async ({ repo, id }) => ({
    id,
    log: await invoke<JobLog | null>("github_job_log", { repo, id }),
  }));
  const shownLog = () => (log.latest?.id === current()?.job.id ? log.latest : undefined);

  const [asking, setAsking] = createSignal(false);
  const [askError, setAskError] = createSignal<string>();
  createEffect(
    on(
      () => current()?.job,
      () => setAskError(undefined),
    ),
  );
  const askClaude = async (workflow: string, job: Job, full: JobDetail) => {
    setAsking(true);
    setAskError(undefined);
    try {
      await fixWithClaude({
        project: currentProject.folder(),
        branch: props.pull.head,
        number: props.pull.number,
        message: fixPrompt({
          number: props.pull.number,
          title: props.pull.title,
          branch: props.pull.head,
          workflow,
          job,
          detail: full,
          log: shownLog()?.log,
        }),
      });
    } catch (error) {
      setAskError(String(error));
    } finally {
      setAsking(false);
    }
  };
  const failedStepLines = (full: JobDetail) => {
    const text = shownLog()?.log;
    const step = firstFailedStep(full);
    return text ? ((step >= 0 ? text.steps[step] : text.steps.flat()) ?? []) : [];
  };

  const [copied, setCopied] = createSignal(false);
  const copyLog = async (full: JobDetail, text: JobLog) => {
    await navigator.clipboard.writeText(logText(full, text)).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <Switch>
      <Match when={props.checks?.workflows.length === 0}>
        <EmptyState
          icon={<QueuedIcon />}
          title="No checks"
          body="Nothing has reported on this pull request's latest commit."
        />
      </Match>
      <Match when={props.checks}>
        {(checks) => (
          <div class="ck">
            <aside class="ck-jobs" aria-label="Jobs">
              <For each={checks().workflows}>
                {(workflow) => (
                  <>
                    <div class="ck-workflow">
                      {workflow.name}
                      <span class="pr-mono">
                        {[eventLabel(workflow.event), checks().sha.slice(0, 7)].filter(Boolean).join(" · ")}
                      </span>
                    </div>
                    <For each={workflow.jobs}>
                      {(job) => (
                        <button
                          type="button"
                          class="ck-job"
                          classList={{ dim: job.state === "skipped" }}
                          aria-current={current()?.job === job ? "true" : undefined}
                          onClick={() => setPicked(jobKey(workflow, job))}
                        >
                          <CheckIcon state={job.state} />
                          <span class="ck-name">{job.name}</span>
                          <span class="ck-time">{timeOf(job, now())}</span>
                        </button>
                      )}
                    </For>
                  </>
                )}
              </For>
              <p class="ck-foot">Skipped jobs don't count.</p>
            </aside>
            <Show when={current()}>
              {(shown) => (
                <section class="ck-detail" aria-label={`Job ${shown().job.name}`}>
                  <header class="ck-head">
                    <CheckIcon state={shown().job.state} />
                    <span class="ck-title">
                      <b>{shown().job.name}</b>
                      <span>{jobLine(shown().job, shownDetail(), now())}</span>
                    </span>
                    <Show when={shownDetail() && shownLog()?.log}>
                      <button
                        type="button"
                        class="pr-button quiet"
                        onClick={() => void copyLog(shownDetail()!, shownLog()!.log!)}
                      >
                        {copied() ? "Copied" : "Copy log"}
                      </button>
                    </Show>
                    <Show when={shown().job.url}>
                      {(url) => (
                        <button type="button" class="pr-button quiet" onClick={() => open(url())}>
                          <ExternalIcon />
                          Open on GitHub
                        </button>
                      )}
                    </Show>
                  </header>
                  <div class="ck-body">
                    <Switch>
                      <Match when={shown().job.id == null}>
                        <p class="ck-quiet">This check reports on its own page.</p>
                      </Match>
                      <Match when={shownDetail()}>
                        {(full) => (
                          <>
                            <Show when={shown().job.state === "failed"}>
                              <div class="ck-fixbar">
                                <span class="ck-fix-text">
                                  <b>{failureSummary(full(), shownLog()?.log).title}</b>
                                  <Show when={askError() ?? failureSummary(full(), shownLog()?.log).line}>
                                    {(line) => (
                                      <span data-tip={line()} data-tip-cut>
                                        {line()}
                                      </span>
                                    )}
                                  </Show>
                                </span>
                                <Show when={fileInErrors(failedStepLines(full()), props.files)}>
                                  {(file) => (
                                    <button
                                      type="button"
                                      class="pr-button quiet"
                                      onClick={() => props.onShowFile(file())}
                                    >
                                      Show in Files
                                    </button>
                                  )}
                                </Show>
                                <button
                                  type="button"
                                  class="pr-button primary small"
                                  disabled={asking() || log.loading}
                                  onClick={() => void askClaude(shown().workflow.name, shown().job, full())}
                                >
                                  Ask Claude to fix
                                </button>
                              </div>
                            </Show>
                            <For each={full().notes}>{(note) => <p class="ck-note">{note}</p>}</For>
                            <Show
                              when={full().steps.length}
                              fallback={
                                <Show when={!full().notes.length}>
                                  <p class="ck-quiet">
                                    {shown().job.state === "queued" ? "Waiting for a runner." : "No steps ran."}
                                  </p>
                                </Show>
                              }
                            >
                              <Show when={shownLog()?.log?.cut}>
                                <p class="ck-quiet">This log is long, so only its first 16 MB is shown.</p>
                              </Show>
                              <div class="ck-steps">
                                <For each={full().steps}>
                                  {(step, index) => (
                                    <>
                                      <button
                                        type="button"
                                        class="ck-step"
                                        classList={{ dim: step.state === "skipped" }}
                                        aria-expanded={openSteps().has(index())}
                                        onClick={() => toggle(index())}
                                      >
                                        <CheckIcon state={step.state} />
                                        <span class="ck-name">{step.name}</span>
                                        <span class="ck-time">{timeOf(step, now())}</span>
                                        <span class="ck-chevron">
                                          <ChevronIcon />
                                        </span>
                                      </button>
                                      <Show when={openSteps().has(index())}>
                                        <Switch>
                                          <Match when={!isDone(shown().job.state)}>
                                            <p class="ck-log-quiet">The log appears when the job finishes.</p>
                                          </Match>
                                          <Match when={shownLog()}>
                                            {(loaded) => (
                                              <Show
                                                when={loaded().log}
                                                fallback={<p class="ck-log-quiet">GitHub has no log for this job.</p>}
                                              >
                                                {(text) => <StepLog lines={text().steps[index()] ?? []} />}
                                              </Show>
                                            )}
                                          </Match>
                                          <Match when={log.error}>
                                            <div class="ck-log-quiet">
                                              <LoadNote
                                                failed
                                                title="Couldn't read the log"
                                                body={explain(log.error)}
                                                onRetry={() => void refetchLog()}
                                              />
                                            </div>
                                          </Match>
                                          <Match when={true}>
                                            <Busy label="Reading the log" class="ck-log-quiet">
                                              <Skeleton width="80%" />
                                              <Skeleton width="55%" />
                                            </Busy>
                                          </Match>
                                        </Switch>
                                      </Show>
                                    </>
                                  )}
                                </For>
                              </div>
                            </Show>
                          </>
                        )}
                      </Match>
                      <Match when={detail.error}>
                        <LoadNote
                          failed
                          title="Couldn't read this job"
                          body={explain(detail.error)}
                          onRetry={() => void refetch()}
                        />
                      </Match>
                      <Match when={true}>
                        <Busy label="Reading the job" class="ck-steps-loading">
                          <Skeleton width="70%" />
                          <Skeleton width="50%" />
                          <Skeleton width="60%" />
                        </Busy>
                      </Match>
                    </Switch>
                  </div>
                </section>
              )}
            </Show>
          </div>
        )}
      </Match>
      <Match when={props.error}>
        <div class="pr-conversation">
          <LoadNote failed title="Couldn't read the checks" body={explain(props.error)} onRetry={props.onRetry} />
        </div>
      </Match>
      <Match when={true}>
        <Busy label="Reading the checks" class="pr-conversation">
          <Skeleton width="40%" />
          <Skeleton width="65%" />
          <Skeleton width="55%" />
        </Busy>
      </Match>
    </Switch>
  );
}
