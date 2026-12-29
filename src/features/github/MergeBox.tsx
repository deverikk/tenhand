import { invoke } from "@tauri-apps/api/core";
import { createEffect, createResource, createSignal, For, Match, on, onCleanup, Show, Switch } from "solid-js";
import { executeCommand } from "../../core";
import { Spinner } from "../../ui/Spinner";
import type { Branches, ListedWorktree } from "../session/worktrees";
import { failedRuns, type PullChecks } from "./checks";
import { fixJob } from "./fixWithClaude";
import { resolveWithClaude } from "./resolveConflicts";
import { AttentionIcon, CheckMarkIcon, ChevronIcon } from "./icons";
import {
  allowedMethods,
  boxOf,
  type ConflictFile,
  type Resolution,
  canUpdate,
  commitTitle,
  firstFailed,
  isSettling,
  METHOD_LABEL,
  METHODS,
  methodDetail,
  outcomeLines,
  pickMethod,
  updatedLines,
  type CleanUp,
  type Mark,
  type MergeState,
  type Method,
  type Outcome,
  type Pulled,
  type Updated,
} from "./merge";
import { CheckIcon } from "./PullChecks";
import { explain } from "./pulls";
import "./MergeBox.css";

const SETTLE_EVERY = 10_000;
const UNKNOWN_EVERY = 3_000;

const MARK_STATE = { ok: "passed", bad: "failed", run: "running", wait: "queued" } as const;

const methodKey = (repo: string) => `tenhand.github.mergeMethod.${repo}`;

const [outcomes, setOutcomes] = createSignal<Record<string, Outcome>>({});
const outcomeKey = (repo: string, number: number) => `${repo}#${number}`;

/** What merging did, kept while the page refreshes around it. */
export const justMerged = (repo: string | null | undefined, number: number) =>
  repo ? outcomes()[outcomeKey(repo, number)] : undefined;

const folderName = (path: string) =>
  path
    .replace(/[\\/]+$/, "")
    .split(/[\\/]/)
    .pop() ?? path;

export interface MergePull {
  number: number;
  title: string;
  head: string;
  commits: number;
}

interface Local {
  worktree: ListedWorktree | null;
  branch: boolean;
}

export function MergeBox(props: {
  repo: string;
  project: string;
  pull: MergePull;
  checks: PullChecks | undefined;
  rerunning: boolean;
  onRerun(runs: number[]): void;
  onShowChecks(): void;
  onMerged(): void;
  onUpdated(): void;
  openThreads: number;
  onSendThreads(): Promise<void>;
  onShowThreads(): void;
  reviewed?: number;
  /** The merge being resolved in the pull request's worktree, and where that worktree is. */
  resolution?: Resolution | null;
  worktree?: string | null;
  onReviewResolution?(): void;
  onPushed?(): void;
  onOpenEditor?(worktree: string): void;
}) {
  const [merge, { refetch }] = createResource(
    () => ({ repo: props.repo, number: props.pull.number }),
    (key) => invoke<MergeState>("github_merge_state", key),
  );
  const shown = () => (merge.latest && merge.latest.id && !merge.error ? merge.latest : undefined);
  createEffect(
    on(
      () => props.reviewed,
      () => void refetch(),
      { defer: true },
    ),
  );
  const [conflicts] = createResource(
    () => {
      const current = shown();
      return current?.mergeable === "CONFLICTING" && props.project
        ? { project: props.project, number: props.pull.number, base: current.base, headSha: current.headSha }
        : null;
    },
    (key) =>
      invoke<ConflictFile[]>("pull_conflicts", key).catch((error) => {
        console.error("[github] could not list the conflicting files", error);
        return [];
      }),
  );
  const box = () => {
    const current = shown();
    return current ? boxOf(current, props.checks, props.openThreads, conflicts.latest, props.resolution) : null;
  };

  createEffect(() => {
    const current = box();
    if (!current || !isSettling(current)) return;
    const timer = setInterval(() => void refetch(), current.checking ? UNKNOWN_EVERY : SETTLE_EVERY);
    onCleanup(() => clearInterval(timer));
  });
  createEffect(
    on(
      () => props.checks,
      () => void refetch(),
      { defer: true },
    ),
  );

  const [method, setMethod] = createSignal<Method>("squash");
  createEffect(() => {
    const current = shown();
    if (current) setMethod(pickMethod(current.methods, localStorage.getItem(methodKey(props.repo))));
  });
  const choose = (picked: Method) => {
    setMethod(picked);
    localStorage.setItem(methodKey(props.repo), picked);
    setMenu(false);
  };

  const [menu, setMenu] = createSignal(false);
  const [confirming, setConfirming] = createSignal(false);
  const [busy, setBusy] = createSignal<string>();
  const [error, setError] = createSignal<string>();
  const [updateMenu, setUpdateMenu] = createSignal(false);
  const [confirmRebase, setConfirmRebase] = createSignal(false);
  const [updated, setUpdated] = createSignal<Updated>();
  const outcome = () => justMerged(props.repo, props.pull.number);
  createEffect(
    on(
      () => props.pull.number,
      () => {
        setConfirming(false);
        setMenu(false);
        setUpdateMenu(false);
        setConfirmRebase(false);
        setUpdated(undefined);
        setError(undefined);
      },
    ),
  );

  const act = async (label: string, work: () => Promise<unknown>) => {
    setBusy(label);
    setError(undefined);
    try {
      await work();
    } catch (reason) {
      setError(explain(reason));
    } finally {
      setBusy(undefined);
    }
  };

  const autoMerge = (on: boolean) =>
    act(on ? "Turning on…" : "Turning off…", async () => {
      await invoke("github_auto_merge", { repo: props.repo, id: shown()!.id, method: on ? method() : null });
      await refetch();
    });

  const updateBranch = (rebase: boolean) => {
    setUpdateMenu(false);
    setConfirmRebase(false);
    const current = shown();
    if (!current) return;
    void act(rebase ? "Rebasing…" : "Updating…", async () => {
      const oldSha = current.headSha;
      const newSha = await invoke<string>("github_update_branch", {
        repo: props.repo,
        id: current.id,
        sha: oldSha,
        rebase,
      });
      const done: Updated = { base: current.base, rebase, pulled: null };
      if (current.sameRepo && newSha && newSha !== oldSha) {
        try {
          done.pulled = await invoke<Pulled>("pull_updated_branch", {
            repo: props.project,
            branch: current.head,
            oldSha,
            newSha,
          });
        } catch (reason) {
          done.pullError = String(reason);
        }
      }
      setUpdated(done);
      await refetch();
      props.onUpdated();
    });
  };

  const updateButton = (primary: boolean) => (
    <span class={`mg-split ${primary ? "primary" : ""}`}>
      <button
        type="button"
        class="mg-split-main"
        disabled={!!busy()}
        data-tip={`Merge ${shown()!.base} into ${shown()!.head}`}
        onClick={() => updateBranch(false)}
      >
        {busy() === "Updating…" || busy() === "Rebasing…" ? busy() : "Update branch"}
      </button>
      <button
        type="button"
        class="mg-split-more"
        aria-label="How to update"
        aria-haspopup="menu"
        aria-expanded={updateMenu()}
        disabled={!!busy()}
        onClick={() => setUpdateMenu(!updateMenu())}
      >
        <ChevronIcon />
      </button>
      <Show when={updateMenu()}>
        <UpdateMenu
          base={shown()!.base}
          onMerge={() => updateBranch(false)}
          onRebase={() => {
            setUpdateMenu(false);
            setConfirmRebase(true);
          }}
          onClose={() => setUpdateMenu(false)}
        />
      </Show>
    </span>
  );

  const resolve = () =>
    void act("Opening…", () =>
      resolveWithClaude({
        project: props.project,
        pull: props.pull,
        base: shown()!.base,
        files: conflicts.latest ?? [],
      }),
    );
  const resolveMyself = () =>
    void act("Starting the merge…", async () => {
      const full = shown()!;
      const worktree =
        props.worktree ??
        (await executeCommand<{ path: string }>("project.checkoutWorktree", { repo: props.project, branch: full.head }))
          .path;
      const conflicted = await invoke<boolean>("start_merge", { path: worktree, base: full.base });
      if (!conflicted) {
        props.onPushed?.();
        throw `${full.base} merged in without conflicts here. Push ${full.head} to update the pull request.`;
      }
      props.onOpenEditor?.(worktree);
    });
  const push = () =>
    void act("Pushing…", async () => {
      await invoke("push_branch", { path: props.worktree });
      props.onPushed?.();
      await refetch();
    });

  const ready = () =>
    void act("Saving on GitHub…", async () => {
      await invoke("github_set_draft", { repo: props.repo, id: shown()!.id, draft: false });
      await refetch();
      props.onUpdated();
    });

  const askClaude = () => {
    const failed = firstFailed(props.checks);
    if (!failed) return;
    void act("Opening…", () =>
      fixJob({
        repo: props.repo,
        project: props.project,
        pull: props.pull,
        workflow: failed.workflow.name,
        job: failed.job,
      }),
    );
  };

  return (
    <Show
      when={outcome()}
      fallback={
        <Switch>
          <Match when={merge.error && !merge.latest}>
            <div class="mg-box">
              <div class="mg-title">Couldn't read whether it can merge</div>
              <p class="mg-note">{explain(merge.error)}</p>
              <div class="mg-actions">
                <button type="button" class="pr-button sunk" onClick={() => void refetch()}>
                  Try again
                </button>
              </div>
            </div>
          </Match>
          <Match when={confirming() && shown()}>
            {(current) => (
              <MergeDialog
                repo={props.repo}
                project={props.project}
                pull={props.pull}
                state={current()}
                method={method()}
                onCancel={() => setConfirming(false)}
                onMerged={(done) => {
                  setConfirming(false);
                  setOutcomes((all) => ({ ...all, [outcomeKey(props.repo, done.number)]: done }));
                  props.onMerged();
                }}
              />
            )}
          </Match>
          <Match when={box()}>
            {(current) => (
              <div class={`mg-box ${current().tone}`}>
                <div class="mg-title">
                  <Show
                    when={shown()?.draft}
                    fallback={<TitleMark tone={current().tone} moving={isSettling(current())} />}
                  >
                    <span class="pr-spill draft">Draft</span>
                  </Show>
                  {current().title}
                </div>
                <For each={current().rows}>
                  {(row) => (
                    <div class="mg-row">
                      <RowMark mark={row.mark} />
                      <span class="mg-row-text" classList={{ "pr-mono": row.mono }} data-tip={row.tip}>
                        {row.text}
                      </span>
                      <span class="mg-row-detail">{row.detail}</span>
                    </div>
                  )}
                </For>
                <Show when={updated()}>
                  {(done) => (
                    <div class="mg-row" role="status">
                      <RowMark mark="ok" />
                      <span class="mg-row-text" data-tip={updatedLines(done()).detail ?? undefined} data-tip-cut>
                        {[updatedLines(done()).title, updatedLines(done()).detail].filter(Boolean).join(" · ")}
                      </span>
                      <span />
                    </div>
                  )}
                </Show>
                <Show when={error()}>
                  {(message) => (
                    <p class="mg-error" role="alert">
                      {message()}
                    </p>
                  )}
                </Show>
                <Show when={confirmRebase()}>
                  <p class="mg-note">
                    Rebasing rewrites the commits already on GitHub. Anyone else with a copy of {shown()!.head} will
                    have to reset it.
                  </p>
                  <div class="mg-actions">
                    <button type="button" class="pr-button quiet" onClick={() => setConfirmRebase(false)}>
                      Cancel
                    </button>
                    <button type="button" class="pr-button primary small" onClick={() => updateBranch(true)}>
                      Rebase on {shown()!.base}
                    </button>
                  </div>
                </Show>
                <div class="mg-actions" hidden={confirmRebase()}>
                  <Switch>
                    <Match when={current().primary === "update"}>{updateButton(true)}</Match>
                    <Match when={current().primary === "threads"}>
                      <button
                        type="button"
                        class="pr-button primary small"
                        disabled={!!busy()}
                        onClick={() => void act("Opening…", () => props.onSendThreads())}
                      >
                        {busy() ??
                          `Send ${props.openThreads === 1 ? "the thread" : `${props.openThreads} threads`} to Claude`}
                      </button>
                      <button type="button" class="pr-button quiet" onClick={() => props.onShowThreads()}>
                        Show
                      </button>
                    </Match>
                    <Match when={current().primary === "resolve"}>
                      <button type="button" class="pr-button primary small" disabled={!!busy()} onClick={resolve}>
                        {busy() ?? "Ask Claude to resolve"}
                      </button>
                      <Show when={props.onOpenEditor}>
                        <button type="button" class="pr-button quiet" disabled={!!busy()} onClick={resolveMyself}>
                          Resolve myself
                        </button>
                      </Show>
                    </Match>
                    <Match when={current().primary === "reviewResolution"}>
                      <Show when={props.worktree && props.resolution && !props.resolution.committed}>
                        <button
                          type="button"
                          class="pr-button primary small"
                          onClick={() => props.onOpenEditor?.(props.worktree!)}
                        >
                          Open editor
                        </button>
                      </Show>
                      <button type="button" class="pr-button sunk" onClick={() => props.onReviewResolution?.()}>
                        Review resolution
                      </button>
                    </Match>
                    <Match when={current().primary === "push"}>
                      <button
                        type="button"
                        class="pr-button primary small"
                        disabled={!!busy() || !props.worktree}
                        onClick={push}
                      >
                        {busy() ?? `Push to ${shown()!.head}`}
                      </button>
                      <button type="button" class="pr-button quiet" onClick={() => props.onReviewResolution?.()}>
                        Review resolution
                      </button>
                    </Match>
                    <Match when={current().primary === "ready"}>
                      <button type="button" class="pr-button primary small" disabled={!!busy()} onClick={ready}>
                        {busy() ?? "Ready for review"}
                      </button>
                    </Match>
                    <Match when={current().primary === "fix"}>
                      <button type="button" class="pr-button primary small" disabled={!!busy()} onClick={askClaude}>
                        {busy() ?? "Ask Claude to fix"}
                      </button>
                      <Show when={props.checks && failedRuns(props.checks).length}>
                        <button
                          type="button"
                          class="pr-button sunk"
                          disabled={props.rerunning}
                          onClick={() => props.onRerun(failedRuns(props.checks!))}
                        >
                          {props.rerunning ? "Re-running…" : "Re-run failed"}
                        </button>
                      </Show>
                    </Match>
                    <Match when={current().primary === "autoMerge"}>
                      <button
                        type="button"
                        class="pr-button primary small"
                        disabled={!!busy()}
                        data-tip={`${METHOD_LABEL[method()]} once everything required passes`}
                        onClick={() => void autoMerge(true)}
                      >
                        {busy() ?? "Merge when ready"}
                      </button>
                      <button type="button" class="pr-button quiet" onClick={() => props.onShowChecks()}>
                        Show checks
                      </button>
                    </Match>
                    <Match when={current().primary === "cancelAutoMerge"}>
                      <button
                        type="button"
                        class="pr-button sunk"
                        disabled={!!busy()}
                        onClick={() => void autoMerge(false)}
                      >
                        {busy() ?? "Don't merge automatically"}
                      </button>
                    </Match>
                  </Switch>
                  <Show when={current().primary !== "update" && canUpdate(shown()!)}>{updateButton(false)}</Show>
                </div>
                <Show
                  when={
                    !shown()?.draft &&
                    current().primary !== "cancelAutoMerge" &&
                    allowedMethods(shown()!.methods).length
                  }
                >
                  <div class="mg-actions">
                    <span class={`mg-split ${current().primary === "merge" ? "primary" : ""}`}>
                      <button
                        type="button"
                        class="mg-split-main"
                        disabled={!current().canMerge || !!busy()}
                        onClick={() => setConfirming(true)}
                      >
                        {METHOD_LABEL[method()]}
                      </button>
                      <button
                        type="button"
                        class="mg-split-more"
                        aria-label="Merge method"
                        aria-haspopup="menu"
                        aria-expanded={menu()}
                        disabled={!!busy()}
                        onClick={() => setMenu(!menu())}
                      >
                        <ChevronIcon />
                      </button>
                      <Show when={menu()}>
                        <MethodMenu
                          state={shown()!}
                          commits={props.pull.commits}
                          chosen={method()}
                          onChoose={choose}
                          onClose={() => setMenu(false)}
                        />
                      </Show>
                    </span>
                  </div>
                </Show>
              </div>
            )}
          </Match>
          <Match when={merge.loading && !merge.latest}>
            <div class="mg-box">
              <div class="mg-title">
                <Spinner />
                Checking whether it can merge
              </div>
            </div>
          </Match>
        </Switch>
      }
    >
      {(done) => <MergedNote outcome={done()} />}
    </Show>
  );
}

function TitleMark(props: { tone: string; moving: boolean }) {
  return (
    <span class={`mg-title-mark ${props.tone}`}>
      <Switch fallback={<AttentionIcon />}>
        <Match when={props.tone === "ok"}>
          <CheckMarkIcon />
        </Match>
        <Match when={props.moving}>
          <Spinner />
        </Match>
      </Switch>
    </span>
  );
}

function RowMark(props: { mark: Mark }) {
  return <CheckIcon state={MARK_STATE[props.mark]} />;
}

function MethodMenu(props: {
  state: MergeState;
  commits: number;
  chosen: Method;
  onChoose(method: Method): void;
  onClose(): void;
}) {
  let menu!: HTMLDivElement;
  dismissOnOutside(
    () => menu,
    () => props.onClose(),
  );
  queueMicrotask(() =>
    menu.querySelector<HTMLElement>("[aria-checked=true], [role=menuitemradio]:not(:disabled)")?.focus(),
  );
  return (
    <div class="menu mg-menu" role="menu" aria-label="Merge method" ref={menu}>
      <For each={METHODS}>
        {(method) => (
          <Show
            when={props.state.methods[method]}
            fallback={
              <button type="button" class="menu-item mg-menu-off" role="menuitemradio" aria-checked="false" disabled>
                {METHOD_LABEL[method]} · off for this repo
              </button>
            }
          >
            <button
              type="button"
              class="menu-item mg-menu-item"
              role="menuitemradio"
              aria-checked={props.chosen === method}
              onClick={() => props.onChoose(method)}
            >
              <span class="mg-menu-check">
                <Show when={props.chosen === method}>
                  <CheckMarkIcon />
                </Show>
              </span>
              <span class="mg-menu-text">
                {METHOD_LABEL[method]}
                <span>{methodDetail(method, props.commits, props.state.base)}</span>
              </span>
            </button>
          </Show>
        )}
      </For>
    </div>
  );
}

export function dismissOnOutside(menu: () => HTMLElement, onClose: () => void) {
  const outside = (event: PointerEvent) => {
    if (!menu().parentElement?.contains(event.target as Node)) onClose();
  };
  const keys = (event: KeyboardEvent) => {
    if (event.key === "Escape") onClose();
  };
  addEventListener("pointerdown", outside, true);
  addEventListener("keydown", keys);
  onCleanup(() => {
    removeEventListener("pointerdown", outside, true);
    removeEventListener("keydown", keys);
  });
}

function UpdateMenu(props: { base: string; onMerge(): void; onRebase(): void; onClose(): void }) {
  let menu!: HTMLDivElement;
  dismissOnOutside(
    () => menu,
    () => props.onClose(),
  );
  queueMicrotask(() => menu.querySelector<HTMLElement>("[role=menuitem]")?.focus());
  return (
    <div class="menu mg-menu" role="menu" aria-label="How to update" ref={menu}>
      <button type="button" class="menu-item mg-menu-item" role="menuitem" onClick={() => props.onMerge()}>
        <span class="mg-menu-check" />
        <span class="mg-menu-text">
          Merge {props.base} in
          <span>Adds a merge commit to the branch</span>
        </span>
      </button>
      <button type="button" class="menu-item mg-menu-item" role="menuitem" onClick={() => props.onRebase()}>
        <span class="mg-menu-check" />
        <span class="mg-menu-text">
          Rebase on {props.base}…<span>Rewrites the branch's commits · asks first</span>
        </span>
      </button>
    </div>
  );
}

function MergeDialog(props: {
  repo: string;
  project: string;
  pull: MergePull;
  state: MergeState;
  method: Method;
  onCancel(): void;
  onMerged(outcome: Outcome): void;
}) {
  const [title, setTitle] = createSignal(commitTitle(props.method, props.pull, props.state));
  const [deleteRemote, setDeleteRemote] = createSignal(true);
  const [cleanLocal, setCleanLocal] = createSignal(true);
  const [merging, setMerging] = createSignal(false);
  const [error, setError] = createSignal<string>();
  const [local] = createResource(
    () => props.project,
    async (repo): Promise<Local> => {
      const [trees, branches] = await Promise.all([
        executeCommand<ListedWorktree[]>("project.listWorktrees", { repo }).catch(() => []),
        executeCommand<Branches>("project.listBranches", { repo }).catch((): Branches => ({ current: null, all: [] })),
      ]);
      const worktree = trees.find((tree) => !tree.main && !tree.missing && tree.branch === props.state.head) ?? null;
      return { worktree, branch: branches.all.includes(props.state.head) };
    },
  );
  const tree = () => local()?.worktree ?? null;
  const willKeepTree = () => Boolean(tree() && (tree()!.changed > 0 || tree()!.locked));
  const hasLocal = () => Boolean(tree() || local()?.branch);

  const submit = async () => {
    if (merging()) return;
    setMerging(true);
    setError(undefined);
    try {
      await invoke("github_merge", {
        repo: props.repo,
        number: props.pull.number,
        method: props.method,
        sha: props.state.headSha,
        title: props.method === "rebase" ? null : title(),
        message: null,
      });
    } catch (reason) {
      setError(explain(reason));
      setMerging(false);
      return;
    }
    const outcome: Outcome = {
      number: props.pull.number,
      base: props.state.base,
      remote: !props.state.sameRepo ? "fork" : props.state.methods.deletesBranch ? "github" : "kept",
      cleanUp: null,
    };
    if (props.state.sameRepo && !props.state.methods.deletesBranch && deleteRemote()) {
      await invoke("github_delete_branch", { repo: props.repo, branch: props.state.head })
        .then(() => (outcome.remote = "deleted"))
        .catch((reason) => (outcome.remoteError = explain(reason)));
    }
    if (hasLocal() && cleanLocal()) {
      await invoke<CleanUp>("clean_merged_branch", {
        repo: props.project,
        branch: props.state.head,
        headSha: props.state.headSha,
      })
        .then((done) => (outcome.cleanUp = done))
        .catch((reason) => (outcome.cleanUpError = String(reason)));
    }
    props.onMerged(outcome);
  };

  const keys = (event: KeyboardEvent) => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      void submit();
    } else if (event.key === "Escape" && !merging()) {
      event.preventDefault();
      props.onCancel();
    }
  };

  return (
    <div
      class="mg-dialog"
      role="dialog"
      aria-label={`${METHOD_LABEL[props.method]} pull request ${props.pull.number}`}
      onKeyDown={keys}
    >
      <h3>
        {METHOD_LABEL[props.method]} #{props.pull.number}
      </h3>
      <Show when={props.method !== "rebase"}>
        <label class="mg-field">
          <span class="mg-field-label">
            Commit message
            <span>From the PR title</span>
          </span>
          <input
            class="mg-input"
            value={title()}
            onInput={(event) => setTitle(event.currentTarget.value)}
            ref={(input) => queueMicrotask(() => input.focus())}
            spellcheck={false}
          />
        </label>
      </Show>
      <div class="mg-checks">
        <Show when={props.state.sameRepo}>
          <Show
            when={!props.state.methods.deletesBranch}
            fallback={
              <div class="mg-check done">
                <CheckMarkIcon />
                <span>GitHub deletes the branch for this repo</span>
              </div>
            }
          >
            <label class="mg-check">
              <input
                type="checkbox"
                checked={deleteRemote()}
                onChange={(e) => setDeleteRemote(e.currentTarget.checked)}
              />
              <span>Delete the branch on GitHub</span>
            </label>
          </Show>
        </Show>
        <Show when={hasLocal()}>
          <Show
            when={!willKeepTree()}
            fallback={
              <div class="mg-check kept">
                <AttentionIcon />
                <span>
                  Worktree kept:{" "}
                  {tree()!.locked
                    ? "you chose to keep it"
                    : `${tree()!.changed} uncommitted file${tree()!.changed === 1 ? "" : "s"}`}
                </span>
              </div>
            }
          >
            <label class="mg-check">
              <input type="checkbox" checked={cleanLocal()} onChange={(e) => setCleanLocal(e.currentTarget.checked)} />
              <span>{tree() ? "Remove the worktree and local branch" : "Delete the local branch"}</span>
              <Show when={tree()}>{(found) => <span class="mg-check-name">{folderName(found().path)}</span>}</Show>
            </label>
          </Show>
        </Show>
      </div>
      <Show when={error()}>
        {(message) => (
          <p class="mg-error" role="alert">
            {message()}
          </p>
        )}
      </Show>
      <div class="mg-dialog-foot">
        <span class="mg-hint">Ctrl+Enter</span>
        <button type="button" class="pr-button quiet" disabled={merging()} onClick={() => props.onCancel()}>
          Cancel
        </button>
        <button type="button" class="pr-button primary small" disabled={merging()} onClick={() => void submit()}>
          {merging() ? "Merging…" : "Merge"}
        </button>
      </div>
    </div>
  );
}

function MergedNote(props: { outcome: Outcome }) {
  const lines = () => outcomeLines(props.outcome);
  return (
    <div class="mg-box merged" role="status">
      <div class="mg-title">
        <span class="mg-title-mark merged">
          <CheckMarkIcon />
        </span>
        {lines().title}
      </div>
      <Show when={lines().done}>{(done) => <p class="mg-note">{done()}</p>}</Show>
      <For each={lines().kept}>
        {(kept) => (
          <div class="mg-row">
            <span class="mg-kept-mark">
              <AttentionIcon />
            </span>
            <span class="mg-row-text" data-tip={kept} data-tip-cut>
              {kept}
            </span>
            <span />
          </div>
        )}
      </For>
    </div>
  );
}
