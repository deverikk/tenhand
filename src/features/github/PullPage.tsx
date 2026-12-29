import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { createEffect, createResource, createSignal, Match, on, onCleanup, Show, Switch } from "solid-js";
import { EmptyState } from "../../ui/EmptyState";
import { Busy, LoadNote, Skeleton } from "../../ui/Loading";
import { currentProject } from "../session";
import { Markdown } from "../session/Markdown";
import { failedRuns, isWatching, overall, tally, type PullChecks as Checks } from "./checks";
import { ExternalIcon, PullIcon, RefreshIcon } from "./icons";
import { CheckIcon, PullChecks } from "./PullChecks";
import { justMerged, MergeBox } from "./MergeBox";
import { PullFiles } from "./PullFiles";
import { ResolutionView } from "./ResolutionView";
import { ConflictEditor } from "./ConflictEditor";
import { worktreeOf } from "./resolveConflicts";
import type { Resolution } from "./merge";
import { pullStore } from "./pullStore";
import { ReviewDialog } from "./ReviewDialog";
import { away, AWAY_EVERY, RUNNING_EVERY } from "./polling";
import { sendThreads } from "./fixWithClaude";
import type { ReviewThread, Threads } from "./threads";
import { AutoFixPanel, AutoFixSwitch } from "./AutoFixPanel";
import { fixKey, type Answered } from "./autofix";
import { autofix } from "./autofixStore";
import { editKey, isUnsaved, pullEdits, whyNot, type People } from "./pullEdit";
import { PullEditor, PullTitleField } from "./PullEditor";
import { PullMenu, type PullWork } from "./PullMenu";
import { PullReviewers } from "./PullReviewers";
import { askConfirm } from "../../ui/confirm";
import { Spinner } from "../../ui/Spinner";
import { Strip } from "../../ui/Strip";
import { AskClaudeReview } from "../session/ClaudeReview";
import { fileKey, viewedFiles } from "../session/review";
import { createPullReview } from "./pullReview";
import { createSuggestions } from "./suggestionStore";
import { SuggestionBar } from "./SuggestionBar";
import { draftReply, setDraftReply } from "./threadReplies";
import { explain, mergeLine, stateOf, type ListError, type PullDetail } from "./pulls";
import "./PullPage.css";

const RESOLUTION_EVERY = 5000;

const STATE_LABEL = { open: "Open", draft: "Draft", merged: "Merged", closed: "Closed" };

const viewedPaths = (place: string, files: PullDetail["files"]) => {
  const marks = viewedFiles(place, files);
  return new Set(files.flatMap((file) => (marks.has(fileKey(file)) ? file.path : [])));
};

type Tab = "conversation" | "files" | "checks" | "resolution";

export function PullPage() {
  const [tab, setTab] = createSignal<Tab>("conversation");
  /** The worktree whose merge is open in the conflict editor. */
  const [editing, setEditing] = createSignal<string | null>(null);
  const [focusFile, setFocusFile] = createSignal<string | null>(null);
  const listed = pullStore.selectedPull;
  const [detail, { refetch }] = createResource(
    () => {
      const repo = pullStore.repo();
      const number = pullStore.selected();
      return repo && number ? { repo, number } : null;
    },
    (key) => invoke<PullDetail>("github_pull_detail", key),
  );
  const shown = () => (detail.latest?.number === pullStore.selected() ? detail.latest : undefined);

  const [checks, { refetch: refetchChecks }] = createResource(
    () => {
      const repo = pullStore.repo();
      const number = pullStore.selected();
      return repo && number ? { repo, number } : null;
    },
    async (key) => ({ number: key.number, checks: await invoke<Checks>("github_pull_checks", key) }),
  );
  const [threads, { refetch: refetchThreads, mutate: setThreads }] = createResource(
    () => {
      const repo = pullStore.repo();
      const number = pullStore.selected();
      return repo && number ? { repo, number } : null;
    },
    async (key) => ({ number: key.number, threads: await invoke<Threads>("github_review_threads", key) }),
  );
  const [people, { refetch: refetchPeople }] = createResource(
    () => {
      const repo = pullStore.repo();
      const number = pullStore.selected();
      return repo && number ? { repo, number } : null;
    },
    async (key) => ({ number: key.number, people: await invoke<People>("github_pull_people", key) }),
  );
  const shownPeople = () =>
    !people.error && people.latest?.number === pullStore.selected() ? people.latest.people : undefined;
  const shownThreads = () => (threads.latest?.number === pullStore.selected() ? threads.latest.threads : undefined);
  const openThreads = () => shownThreads()?.threads.filter((thread) => !thread.resolved).length ?? 0;
  const replyTo = async (thread: ReviewThread, body: string) => {
    await invoke("github_reply_thread", {
      repo: pullStore.repo(),
      number: pullStore.selected(),
      commentId: thread.comments[0].id,
      body,
    });
    await refetchThreads();
  };
  const resolveThread = async (thread: ReviewThread, resolved: boolean) => {
    await invoke("github_resolve_thread", { id: thread.id, resolved });
    const current = threads.latest;
    if (current)
      setThreads({
        ...current,
        threads: {
          ...current.threads,
          threads: current.threads.threads.map((other) =>
            other.id === thread.id
              ? {
                  ...other,
                  resolved,
                  resolvedBy: resolved ? current.threads.viewer : null,
                  canResolve: !resolved,
                  canUnresolve: resolved,
                }
              : other,
          ),
        },
      });
    void refetchThreads();
  };
  const [sendError, setSendError] = createSignal<string>();
  const sendToClaude = async (list: ReviewThread[]) => {
    const full = shown();
    const known = shownThreads();
    if (!full || !known || !list.length) return;
    await sendThreads({
      repo: pullStore.repo()!,
      project: currentProject.folder(),
      pull: { number: full.number, title: full.title, head: full.head },
      viewer: known.viewer,
      threads: list,
    });
  };
  const openList = () => shownThreads()?.threads.filter((thread) => !thread.resolved) ?? [];
  const sendOpenThreads = async () => {
    setSendError(undefined);
    try {
      await sendToClaude(openList());
    } catch (error) {
      setSendError(explain(error));
    }
  };
  const shownChecks = () => (checks.latest?.number === pullStore.selected() ? checks.latest.checks : undefined);
  const [rerunning, setRerunning] = createSignal(false);
  const [rerunError, setRerunError] = createSignal<string>();
  const rerunFailed = async (runs: number[]) => {
    setRerunning(true);
    setRerunError(undefined);
    try {
      await invoke("github_rerun_failed", { repo: pullStore.repo(), runs });
      await refetchChecks();
    } catch (error) {
      const refused = (error as ListError | undefined)?.kind === "noAccess";
      setRerunError(refused ? "Your account can't re-run jobs in this repository." : explain(error));
    } finally {
      setRerunning(false);
    }
  };
  const [reviewing, setReviewing] = createSignal(false);
  const [reviewed, setReviewed] = createSignal(0);
  createEffect(() => {
    pullStore.selected();
    setRerunError(undefined);
    setSendError(undefined);
    setFocusFile(null);
    setReviewing(false);
    setAsking(undefined);
    setEditing(null);
    setStarted(false);
    setWork(undefined);
  });
  createEffect(() => {
    const wanted = pullStore.wanted();
    if (!wanted || wanted.number !== pullStore.selected()) return;
    setTab(wanted.tab);
    pullStore.want(null);
  });
  const news = () => {
    const banner = pullStore.banner();
    return banner && banner.target.number === pullStore.selected() ? banner : null;
  };

  const canReview = () => {
    const full = shown();
    const viewer = pullStore.list()?.viewer;
    return Boolean(full && viewer && !full.merged && !full.closed && full.author !== viewer);
  };
  const afterReview = async () => {
    setReviewing(false);
    setReviewed((count) => count + 1);
    await Promise.all([refetchThreads(), refetchPeople(), pullStore.refresh()]);
  };
  const afterMerge = async () => {
    await Promise.all([refetch(), refetchPeople(), pullStore.refresh()]);
  };

  const claude = createPullReview(() => {
    const pull = shown();
    const repo = pullStore.repo();
    const project = currentProject.folder();
    return pull && repo && project ? { repo, project, pull } : null;
  });
  const [asking, setAsking] = createSignal<{ x: number; y: number }>();
  const askClaude = (button: HTMLElement) => {
    if (claude.running() || claude.hidden()) {
      claude.show();
      setTab("files");
      return;
    }
    const { left, bottom } = button.getBoundingClientRect();
    setAsking({ x: left, y: bottom + 6 });
  };

  const suggestions = createSuggestions(
    () => {
      const full = shown();
      const repo = pullStore.repo();
      const project = currentProject.folder();
      return full && repo && project
        ? { repo, number: full.number, project, head: full.head, headSha: full.headSha }
        : null;
    },
    {
      async pushed(ids) {
        for (const thread of shownThreads()?.threads ?? [])
          if (ids.includes(thread.id) && thread.canResolve && !thread.resolved)
            await resolveThread(thread, true).catch((error) => console.error("[github] could not resolve", error));
        await Promise.all([afterMerge(), refetchChecks(), refetchThreads()]);
      },
    },
  );
  /** Why suggested changes can't be applied to this pull request, if they can't. */
  const cantApply = () => {
    const full = shown();
    if (!full?.sameRepo) return "You can't apply this one. Its branch is in another repository.";
    if (!shownPeople()?.canEdit) return "Only the author and maintainers can apply this.";
    return null;
  };

  const [started, setStarted] = createSignal(false);
  const key = () => editKey(pullStore.repo() ?? "", pullStore.selected() ?? 0);
  const writing = () => started() && pullEdits.of(key()) !== undefined;
  const unsaved = () => {
    const edit = pullEdits.of(key());
    return !writing() && edit !== undefined && isUnsaved(edit);
  };
  const startWriting = () => {
    const full = shown();
    if (!full) return;
    pullEdits.start(key(), full);
    setTab("conversation");
    setStarted(true);
  };
  const discard = async () => {
    const dropped = key();
    const sure = await askConfirm({
      title: "Throw away your changes?",
      body: "What you wrote isn't saved on GitHub.",
      action: "Throw away",
      danger: true,
    });
    if (sure) pullEdits.drop(dropped);
  };
  const [work, setWork] = createSignal<{ of: PullWork; error?: string }>();
  const startWork = async (of: PullWork) => {
    const number = pullStore.selected();
    const here = () => pullStore.selected() === number;
    setWork({ of });
    try {
      await of.run();
      if (here()) setReviewed((count) => count + 1);
      await afterMerge();
      if (here()) setWork(undefined);
    } catch (error) {
      if (here()) setWork({ of, error: whyNot(error) });
    }
  };

  const fix = () => {
    const found = autofix.of(pullStore.repo(), pullStore.selected() ?? 0);
    return found?.on ? found : undefined;
  };
  /** Only your own pull request, from a branch of this repository, can be pushed to without asking anyone. */
  const fixable = () => {
    const full = shown();
    const project = currentProject.folder();
    if (!full || !project || full.merged || full.closed || !full.sameRepo) return null;
    if (full.author !== pullStore.list()?.viewer) return null;
    const { number, title, url, head, base, headSha } = full;
    return { repo: pullStore.repo()!, number, title, url, head, base, headSha, project };
  };
  const postReply = async (thread: Answered) => {
    const repo = pullStore.repo()!;
    const number = pullStore.selected()!;
    const body = draftReply(repo, number, thread.id);
    if (!body) throw new Error("There's no reply to post. Write one under Files.");
    await invoke("github_reply_thread", { repo, number, commentId: thread.first, body });
    setDraftReply(repo, number, thread.id, null);
    autofix.putAway(fixKey(repo, number), thread.id);
    await refetchThreads();
  };
  createEffect(
    on(
      () => [pullStore.selected(), fix()?.pushedAt] as const,
      ([number, pushedAt], before) => {
        if (before && before[0] === number && pushedAt && pushedAt !== before[1])
          void Promise.all([afterMerge(), refetchChecks()]);
      },
    ),
  );

  const [resolution, { refetch: refetchResolution }] = createResource(
    () => {
      const pull = listed();
      const full = shown();
      const project = currentProject.folder();
      return pull && full && project && pull.mergeable === "CONFLICTING"
        ? { project, head: full.head, pushed: full.headSha, number: full.number }
        : null;
    },
    async (key) => {
      const worktree = await worktreeOf(key.project, key.head);
      if (!worktree) return { number: key.number, worktree: null, resolution: null };
      const found = await invoke<Resolution | null>("merge_resolution", { path: worktree, pushed: key.pushed }).catch(
        (error) => {
          console.error("[github] could not read the resolution", error);
          return null;
        },
      );
      return { number: key.number, worktree, resolution: found };
    },
  );
  const local = () => (resolution.latest?.number === pullStore.selected() ? resolution.latest : undefined);
  createEffect(() => {
    if (listed()?.mergeable !== "CONFLICTING" || away()) return;
    const timer = setInterval(() => void refetchResolution(), RESOLUTION_EVERY);
    onCleanup(() => clearInterval(timer));
  });
  createEffect(() => {
    if (tab() === "resolution" && !local()?.resolution) setTab("conversation");
  });

  const watching = () => {
    const current = shownChecks();
    return Boolean(current && isWatching(current));
  };

  createEffect(() => {
    if (!watching()) return;
    const timer = setInterval(() => void refetchChecks(), away() ? AWAY_EVERY : RUNNING_EVERY);
    onCleanup(() => clearInterval(timer));
  });

  return (
    <section class="pr-page">
      <Show
        when={listed()}
        fallback={
          <EmptyState icon={<PullIcon />} title="Pick a pull request" body="Choose one from the list to see it here." />
        }
      >
        {(pull) => (
          <Show
            when={!editing() || !shown()}
            fallback={
              <ConflictEditor
                project={currentProject.folder()!}
                worktree={editing()!}
                base={shown()!.base}
                pull={{ number: shown()!.number, title: shown()!.title, head: shown()!.head }}
                onClose={() => {
                  setEditing(null);
                  void refetchResolution();
                }}
                onFinished={() => {
                  setEditing(null);
                  setTab("conversation");
                  void afterMerge();
                  void refetchResolution();
                }}
              />
            }
          >
            <header class="pr-head">
              <div class="pr-head-top">
                <span class={`pr-spill ${stateOf(shown() ?? pull())}`}>{STATE_LABEL[stateOf(shown() ?? pull())]}</span>
                <span class="pr-mono">{pullStore.repo()}</span>
                <span class="pr-gap" />
                <Show when={watching()}>
                  <span class="pr-watching">
                    <span class="pr-pulse" />
                    {away()
                      ? "Checks running · checking every 5 min while you're away"
                      : "Watching every 10 s while checks run"}
                  </span>
                </Show>
                <Show when={canReview() && shown()}>
                  {(full) => (
                    <>
                      <button
                        type="button"
                        class="pr-button sunk"
                        aria-haspopup="dialog"
                        disabled={claude.starting()}
                        onClick={(event) => askClaude(event.currentTarget)}
                      >
                        {claude.starting()
                          ? "Getting the code…"
                          : claude.running()
                            ? "Claude is reviewing"
                            : claude.hidden()
                              ? "Show Claude's review"
                              : "Review with Claude"}
                      </button>
                      <span class="rw-anchor">
                        <button
                          type="button"
                          class="pr-button"
                          aria-expanded={reviewing()}
                          onClick={() => setReviewing(!reviewing())}
                        >
                          Review changes
                        </button>
                        <Show when={reviewing()}>
                          <ReviewDialog
                            repo={pullStore.repo()!}
                            number={full().number}
                            author={full().author}
                            commit={full().headSha}
                            onClose={() => setReviewing(false)}
                            onSubmitted={() => void afterReview()}
                            viewer={pullStore.list()?.viewer}
                          />
                        </Show>
                      </span>
                    </>
                  )}
                </Show>
                <Show when={fixable()}>{(pull) => <AutoFixSwitch pull={pull()} />}</Show>
                <button
                  type="button"
                  class="pr-button quiet"
                  onClick={() =>
                    void openUrl(pull().url).catch((error) => console.error("[github] could not open the PR", error))
                  }
                >
                  <ExternalIcon />
                  Open on GitHub
                </button>
                <Show when={shownPeople()?.canEdit && shown()}>
                  {(full) => (
                    <>
                      <Show when={!writing()}>
                        <button type="button" class="pr-button sunk" onClick={startWriting}>
                          Edit
                        </button>
                      </Show>
                      <Show when={!full().merged && !full().closed}>
                        <PullMenu
                          repo={pullStore.repo()!}
                          pull={full()}
                          id={shownPeople()!.id}
                          onWork={(next) => void startWork(next)}
                        />
                      </Show>
                    </>
                  )}
                </Show>
              </div>
              <Show
                when={writing()}
                fallback={
                  <h1>
                    {pull().title} <span class="pr-num">#{pull().number}</span>
                  </h1>
                }
              >
                <PullTitleField repo={pullStore.repo()!} number={pull().number} />
              </Show>
              <div class="pr-head-sub">
                <Show when={shown()} fallback={<span class="pr-mono">{pull().head}</span>}>
                  {(full) => (
                    <>
                      <span>{mergeLine(full(), pullStore.list()?.viewer)}</span>
                      <span class="pr-branch pr-mono">{full().head}</span>
                      <span aria-label="into">→</span>
                      <span class="pr-branch pr-mono">{full().base}</span>
                      <span class="pr-mono">
                        <span class="pr-added">+{full().additions}</span>{" "}
                        <span class="pr-removed">−{full().deletions}</span>
                      </span>
                    </>
                  )}
                </Show>
              </div>
              <Show when={work()}>
                {(current) => (
                  <div class="pe-notice">
                    <Show when={current().error} fallback={<Strip title="Saving on GitHub" icon={<Spinner />} />}>
                      {(error) => (
                        <Strip failed title={current().of.failed} body={error()} onDismiss={() => setWork(undefined)}>
                          <button type="button" class="strip-button" onClick={() => void startWork(current().of)}>
                            Try again
                          </button>
                        </Strip>
                      )}
                    </Show>
                  </div>
                )}
              </Show>
              <Show when={claude.error()}>
                {(message) => (
                  <div class="pe-notice">
                    <Strip failed title="Claude's review" body={message()} onDismiss={claude.forget} />
                  </div>
                )}
              </Show>
              <Show when={unsaved()}>
                <div class="pe-notice">
                  <Strip
                    failed
                    title="Not saved on GitHub"
                    body="Your changes to the title and description are kept here"
                  >
                    <button type="button" class="strip-button quiet" onClick={() => void discard()}>
                      Throw away
                    </button>
                    <button type="button" class="strip-button" disabled={!shown()} onClick={startWriting}>
                      Go on
                    </button>
                  </Strip>
                </div>
              </Show>
              <Show when={news()}>
                {(banner) => (
                  <div class="pr-banner" role="status">
                    <span class="pr-banner-text">
                      <b>{banner().title}</b>
                      <span>{banner().body}</span>
                    </span>
                    <Show when={tab() !== banner().target.tab}>
                      <button
                        type="button"
                        class="pr-button sunk"
                        onClick={() => {
                          setTab(banner().target.tab);
                          pullStore.setBanner(null);
                        }}
                      >
                        Show
                      </button>
                    </Show>
                    <button
                      type="button"
                      class="pr-button icon quiet"
                      aria-label="Dismiss"
                      data-tip="Dismiss"
                      onClick={() => pullStore.setBanner(null)}
                    >
                      <svg viewBox="0 0 16 16" aria-hidden="true">
                        <path d="M4 4l8 8M12 4l-8 8" />
                      </svg>
                    </button>
                  </div>
                )}
              </Show>
              <Show when={fix()}>
                {(current) => (
                  <AutoFixPanel fix={current()} onShowThreads={() => setTab("files")} onPostReply={postReply} />
                )}
              </Show>
            </header>
            <nav class="pr-tabs" role="tablist" aria-label="Pull request sections">
              <button
                type="button"
                role="tab"
                aria-selected={tab() === "conversation"}
                onClick={() => setTab("conversation")}
              >
                Conversation
              </button>
              <button type="button" role="tab" aria-selected={tab() === "files"} onClick={() => setTab("files")}>
                Files
                <Show when={shown()}>{(full) => <span class="pr-tab-count">{full().files.length}</span>}</Show>
              </button>
              <button type="button" role="tab" aria-selected={tab() === "checks"} onClick={() => setTab("checks")}>
                <Show when={shownChecks()}>{(current) => <CheckIcon state={overall(current())} />}</Show>
                Checks
                <Show when={shownChecks()}>
                  {(current) => (
                    <Show when={tally(current()).counted}>
                      <span class="pr-tab-count">
                        {tally(current()).passed} of {tally(current()).counted}
                      </span>
                    </Show>
                  )}
                </Show>
              </button>
              <Show when={local()?.resolution}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab() === "resolution"}
                  onClick={() => setTab("resolution")}
                >
                  Resolution
                  <span class="pr-tab-count">
                    {local()!.resolution!.files.filter((file) => file.resolved).length} of{" "}
                    {local()!.resolution!.files.length}
                  </span>
                </button>
              </Show>
              <Show when={tab() === "checks" && shownChecks() && failedRuns(shownChecks()!).length}>
                <span class="pr-tabs-gap" />
                <span class="pr-tabs-tools">
                  <Show when={rerunError()}>
                    {(message) => (
                      <span class="pr-rerun-error" role="alert" data-tip={message()} data-tip-cut>
                        {message()}
                      </span>
                    )}
                  </Show>
                  <button
                    type="button"
                    class="pr-button sunk"
                    disabled={rerunning()}
                    onClick={() => void rerunFailed(failedRuns(shownChecks()!))}
                  >
                    <RefreshIcon />
                    {rerunning() ? "Re-running…" : "Re-run failed"}
                  </button>
                </span>
              </Show>
              <Show when={tab() === "files" && openThreads()}>
                <span class="pr-tabs-gap" />
                <span class="pr-tabs-tools">
                  <Show when={sendError()}>
                    {(message) => (
                      <span class="pr-rerun-error" role="alert" data-tip={message()} data-tip-cut>
                        {message()}
                      </span>
                    )}
                  </Show>
                  <span class="pr-thread-count">
                    {openThreads()} open {openThreads() === 1 ? "thread" : "threads"}
                  </span>
                  <button type="button" class="pr-button sunk" onClick={() => void sendOpenThreads()}>
                    Send {openThreads() === 1 ? "it" : openThreads()} to Claude
                  </button>
                </span>
              </Show>
            </nav>
            <div class="pr-tab-body">
              <Switch>
                <Match when={tab() === "resolution" && local()?.resolution && local()?.worktree}>
                  <ResolutionView worktree={local()!.worktree!} resolution={local()!.resolution!} />
                </Match>
                <Match when={tab() === "checks"}>
                  <PullChecks
                    repo={pullStore.repo()!}
                    pull={pull()}
                    files={shown()?.files.map((file) => file.path) ?? []}
                    checks={shownChecks()}
                    error={checks.error}
                    onRetry={() => void refetchChecks()}
                    onShowFile={(path) => {
                      setFocusFile(path);
                      setTab("files");
                    }}
                  />
                </Match>
                <Match when={shown()}>
                  {(full) => (
                    <Show
                      when={tab() === "files"}
                      fallback={
                        <div class="pr-split">
                          <div class="pr-conversation">
                            <Show
                              when={writing()}
                              fallback={
                                <article class="pr-desc">
                                  <header class="pr-desc-head">
                                    <Show when={shownPeople() && !shownPeople()!.canEdit}>
                                      <span class="pe-locked">Only the author and maintainers can edit this</span>
                                    </Show>
                                    <b>{full().author ?? "Someone"}</b> wrote
                                  </header>
                                  <Show
                                    when={full().body.trim()}
                                    fallback={<p class="pr-desc-empty">No description.</p>}
                                  >
                                    <div class="pr-desc-body">
                                      <Markdown text={full().body} repo={pullStore.repo()} chips />
                                    </div>
                                  </Show>
                                </article>
                              }
                            >
                              <PullEditor
                                repo={pullStore.repo()!}
                                project={currentProject.folder()}
                                pull={full()}
                                onSaved={afterMerge}
                              />
                            </Show>
                          </div>
                          <Show
                            when={(!full().merged && !full().closed) || justMerged(pullStore.repo(), full().number)}
                          >
                            <aside class="pr-side" aria-label="Merging and reviewers">
                              <MergeBox
                                repo={pullStore.repo()!}
                                project={currentProject.folder()}
                                pull={{
                                  number: full().number,
                                  title: full().title,
                                  head: full().head,
                                  commits: full().commits,
                                }}
                                checks={shownChecks()}
                                rerunning={rerunning()}
                                onRerun={(runs) => void rerunFailed(runs)}
                                onShowChecks={() => setTab("checks")}
                                onMerged={() => void afterMerge()}
                                onUpdated={() => void afterMerge()}
                                openThreads={openThreads()}
                                reviewed={reviewed()}
                                onSendThreads={() => sendToClaude(openList())}
                                onShowThreads={() => setTab("files")}
                                resolution={local()?.resolution}
                                worktree={local()?.worktree}
                                onOpenEditor={(worktree) => {
                                  setEditing(worktree);
                                  void refetchResolution();
                                }}
                                onReviewResolution={() => {
                                  void refetchResolution();
                                  setTab("resolution");
                                }}
                                onPushed={() => {
                                  setTab("conversation");
                                  void afterMerge();
                                  void refetchResolution();
                                }}
                              />
                              <Show when={!full().merged && !full().closed}>
                                <PullReviewers
                                  repo={pullStore.repo()!}
                                  number={full().number}
                                  files={full().files}
                                  people={shownPeople()}
                                  error={people.error ? "Couldn't read who reviews this." : undefined}
                                  onChanged={async () => {
                                    setReviewed((count) => count + 1);
                                    await Promise.all([refetchPeople(), pullStore.refresh()]);
                                  }}
                                />
                              </Show>
                            </aside>
                          </Show>
                        </div>
                      }
                    >
                      <PullFiles
                        repo={pullStore.repo()!}
                        pull={full()}
                        focus={focusFile()}
                        threads={shownThreads()}
                        onReply={replyTo}
                        onResolve={resolveThread}
                        onSend={sendToClaude}
                        canComment={canReview()}
                        suggestions={suggestions}
                        review={claude}
                        blocked={cantApply()}
                      />
                    </Show>
                  )}
                </Match>
                <Match when={detail.error}>
                  <div class="pr-conversation">
                    <LoadNote
                      failed
                      title="Couldn't read this pull request"
                      body={explain(detail.error)}
                      onRetry={() => void refetch()}
                    />
                  </div>
                </Match>
                <Match when={true}>
                  <Busy label="Reading the pull request" class="pr-conversation">
                    <Skeleton width="60%" />
                    <Skeleton width="85%" />
                    <Skeleton width="40%" />
                  </Busy>
                </Match>
              </Switch>
            </div>
            <Show when={asking() && shown()}>
              {(full) => (
                <AskClaudeReview
                  at={asking()!}
                  all={claude.files()}
                  unviewed={claude.files().filter((path) => {
                    const place = `github:${pullStore.repo()}#${full().number}`;
                    return !viewedPaths(place, full().files).has(path);
                  })}
                  onBranch
                  everything="Everything in it"
                  lead="Claude reads the code in a copy that's removed afterwards. Nothing from the pull request is run, and nothing is posted until you submit your review."
                  model={null}
                  onClose={() => setAsking(undefined)}
                  onStart={(files, lookFor) => {
                    setAsking(undefined);
                    setTab("files");
                    void claude.start(files, lookFor || undefined);
                  }}
                />
              )}
            </Show>
            <SuggestionBar store={suggestions} canApply={!cantApply() && !pull().merged} />
          </Show>
        )}
      </Show>
    </section>
  );
}
