import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { createEffect, createMemo, createResource, createSignal, For, Match, onCleanup, Show, Switch } from "solid-js";
import { EmptyState } from "../../ui/EmptyState";
import { Busy, LoadNote, Skeleton } from "../../ui/Loading";
import { Spinner } from "../../ui/Spinner";
import {
  eventLabel,
  firstToShow,
  isWatching,
  jobKey,
  jobLine,
  timeOf,
  type CheckState,
  type JobDetail,
  type PullChecks as Checks,
} from "./checks";
import { ExternalIcon, FailedIcon, PassedIcon, QueuedIcon, SkippedIcon } from "./icons";
import { explain } from "./pulls";
import "./PullChecks.css";

export function CheckIcon(props: { state: CheckState | null }) {
  return (
    <span class={`ck-state ${props.state ?? "skipped"}`}>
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

const open = (url: string) => void openUrl(url).catch((error) => console.error("[github] could not open", error));

export function PullChecks(props: { repo: string; checks: Checks | undefined; error: unknown; onRetry: () => void }) {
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
                              <div class="ck-steps">
                                <For each={full().steps}>
                                  {(step) => (
                                    <div class="ck-step" classList={{ dim: step.state === "skipped" }}>
                                      <CheckIcon state={step.state} />
                                      <span class="ck-name">{step.name}</span>
                                      <span class="ck-time">{timeOf(step, now())}</span>
                                    </div>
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
