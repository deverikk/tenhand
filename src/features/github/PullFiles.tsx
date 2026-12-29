import { createMemo, createSignal, For, Show } from "solid-js";
import { threadKey, type CommentTarget, type Thread } from "../session/comments";
import { CommentCard, CommentComposer, type CommentActions } from "../session/ReviewComments";
import { commentStops, createDiffNav } from "../session/diffNav";
import { DiffKeys } from "../session/DiffPosition";
import {
  CommentIcon,
  Counts,
  createDiffLayout,
  createNarrow,
  FileDiffPane,
  REVIEW_BESIDE_WIDTH,
  ViewedBox,
} from "../session/ReviewPage";
import {
  fileKey,
  fileName,
  fileTip,
  groupByFolder,
  isGenerated,
  matchesFilter,
  setViewed,
  viewedFiles,
  type ChangedFile,
} from "../session/review";
import { SearchIcon } from "./icons";
import { addPending, asReviewComment, editPending, pendingComments, removePending } from "./pendingReview";
import type { PullDetail } from "./pulls";
import { ReviewThreadCard } from "./ReviewThreadCard";
import { ClaudeReviewPanel, InlineFinding, type FindingActions } from "../session/ClaudeReview";
import { findingKey, findingThread } from "../session/findings";
import { pullFileVersions, type PullReview } from "./pullReview";
import { Suggestion } from "./Suggestion";
import type { Suggestions } from "./suggestionStore";
import { draftReply, setDraftReply } from "./threadReplies";
import { openByFile, placedThreads, threadSummary, type ReviewThread, type Threads } from "./threads";
import "../session/ReviewPage.css";

export function PullFiles(props: {
  repo: string;
  pull: PullDetail;
  focus?: string | null;
  threads?: Threads;
  onReply(thread: ReviewThread, body: string): Promise<void>;
  onResolve(thread: ReviewThread, resolved: boolean): Promise<void>;
  onSend(threads: ReviewThread[]): Promise<void>;
  canComment: boolean;
  suggestions: Suggestions;
  review: PullReview;
  /** Why suggested changes can't be applied from here. */
  blocked: string | null;
}) {
  let root!: HTMLDivElement;
  const layout = createDiffLayout(() => root);
  const stacked = createNarrow(() => root, REVIEW_BESIDE_WIDTH);
  const place = () => `github:${props.repo}#${props.pull.number}`;
  const [filter, setFilter] = createSignal("");
  const [selected, setSelected] = createSignal(props.focus ?? props.pull.files[0]?.path ?? null);
  const [marks, setMarks] = createSignal(viewedFiles(place(), props.pull.files));

  const shown = createMemo(() => props.pull.files.filter((file) => matchesFilter(file, filter())));
  const groups = () => groupByFolder(shown().filter((file) => !isGenerated(file)));
  const generated = () => shown().filter(isGenerated);
  const current = () => props.pull.files.find((file) => file.path === selected());
  const isViewed = (file: ChangedFile) => marks().has(fileKey(file));
  const markViewed = (file: ChangedFile, on: boolean) => {
    setViewed(place(), file, on);
    setMarks(viewedFiles(place(), props.pull.files));
  };
  const load = (file: ChangedFile) =>
    pullFileVersions(props.repo, props.pull, file).catch((error: unknown) => {
      throw new Error(
        typeof error === "object" && error && "message" in error
          ? String(error.message)
          : "Couldn't read it from GitHub.",
      );
    });

  const Row = (rowProps: { file: ChangedFile }) => (
    <div
      class="review-row"
      classList={{ current: rowProps.file.path === selected(), generated: isGenerated(rowProps.file) }}
    >
      <button
        type="button"
        class="review-file"
        aria-current={rowProps.file.path === selected() ? "true" : undefined}
        data-tip={fileTip(rowProps.file)}
        onClick={() => setSelected(rowProps.file.path)}
      >
        <span class={`review-status s-${rowProps.file.status}`}>{rowProps.file.status}</span>
        <span class="review-name">{fileName(rowProps.file.path)}</span>
        <span class="review-counts">
          <Show when={openCounts().get(rowProps.file.path)}>
            {(count) => (
              <span class="review-cc" aria-label={`${count()} open ${count() === 1 ? "thread" : "threads"}`}>
                <CommentIcon />
                {count()}
              </span>
            )}
          </Show>
          <Show when={!isGenerated(rowProps.file)} fallback={<span class="review-muted">hidden</span>}>
            <Counts file={rowProps.file} />
          </Show>
        </span>
      </button>
      <ViewedBox
        on={isViewed(rowProps.file)}
        label={`Viewed ${rowProps.file.path}`}
        onChange={(on) => markViewed(rowProps.file, on)}
      />
    </div>
  );

  const viewedCount = () => props.pull.files.filter(isViewed).length;
  const allThreads = () => props.threads?.threads ?? [];
  const openCounts = () => openByFile(allThreads());
  const [unfolded, setUnfolded] = createSignal(new Set<string>());
  const unfold = (id: string, on: boolean) =>
    setUnfolded((all) => {
      const next = new Set(all);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const [draft, setDraft] = createSignal<(CommentTarget & { file: string }) | null>(null);
  const pending = () => pendingComments(props.repo, props.pull.number);
  const pendingActions: CommentActions = {
    async add(target, body) {
      const file = draft()?.file;
      if (!file) return;
      addPending(props.repo, props.pull.number, file, target, body);
      setDraft(null);
    },
    async edit(comment, body) {
      editPending(props.repo, props.pull.number, comment.id, body);
    },
    async remove(comment) {
      removePending(props.repo, props.pull.number, comment.id);
    },
    cancelDraft: () => setDraft(null),
  };
  const threadsFor = (path: string): Thread[] => [
    ...placedThreads(allThreads(), path),
    ...props.review
      .open()
      .filter((finding) => finding.file === path)
      .map((finding) => findingThread(finding, props.review.placed(finding))),
    ...pending()
      .filter((comment) => comment.path === path)
      .map((comment): Thread => ({ kind: "comment", comment: asReviewComment(comment) })),
    ...(draft()?.file === path ? [{ kind: "draft", target: draft()! } satisfies Thread] : []),
  ];
  const openThreadsFor = (path: string) => {
    const resolved = new Set(allThreads().flatMap((thread) => (thread.resolved ? thread.id : [])));
    return threadsFor(path).filter((thread) => thread.kind !== "external" || !resolved.has(thread.key));
  };
  const order = () => [...groups().flatMap((group) => group.files), ...generated()];
  const nav = createDiffNav({
    files: order,
    selected,
    select: setSelected,
    isViewed,
    markViewed,
    comments: createMemo(() => commentStops(order(), openThreadsFor)),
  });
  const findingActions: FindingActions = {
    ...props.review.actions,
    show: (finding) => {
      setFilter("");
      nav.show({ key: threadKey(findingThread(finding, props.review.placed(finding))), file: finding.file });
    },
  };
  const showThread = (thread: Thread) => {
    if (thread.kind === "comment") return <CommentCard comment={thread.comment} actions={pendingActions} />;
    if (thread.kind === "draft")
      return (
        <CommentComposer
          action="Add comment"
          hint="Goes out with your review · Ctrl+Enter adds it · Esc cancels"
          onSave={(body) => pendingActions.add(thread.target, body)}
          onCancel={pendingActions.cancelDraft}
        />
      );
    if (thread.key.startsWith("claude-"))
      return (
        <Show when={props.review.open().find((finding) => findingKey(finding) === thread.key)}>
          {(finding) => (
            <InlineFinding
              finding={finding()}
              placed={props.review.placed(finding())}
              busy={props.review.busy()}
              actions={findingActions}
            />
          )}
        </Show>
      );
    const found = allThreads().find((candidate) => candidate.id === thread.key);
    return found ? (
      <ReviewThreadCard
        thread={found}
        viewer={props.threads!.viewer}
        repo={props.repo}
        unfolded={unfolded().has(found.id)}
        suggestion={(pick) => (
          <Suggestion
            pick={pick}
            store={props.suggestions}
            blocked={props.blocked}
            open={!found.resolved && !props.pull.merged && !props.pull.closed}
            onAskClaude={() => void props.onSend([found])}
          />
        )}
        onUnfold={(on) => unfold(found.id, on)}
        draft={draftReply(props.repo, props.pull.number, found.id)}
        onDraft={(text) => setDraftReply(props.repo, props.pull.number, found.id, text)}
        onSend={() => props.onSend([found])}
        onReply={(body) => props.onReply(found, body)}
        onResolve={(resolved) => props.onResolve(found, resolved)}
      />
    ) : null;
  };

  return (
    <div
      class="review-body pr-files"
      classList={{ "with-claude": props.review.shown(), stacked: stacked() }}
      ref={root}
    >
      <aside class="review-files" aria-label="Changed files">
        <label class="review-filter">
          <SearchIcon />
          <input
            type="text"
            placeholder="Filter files"
            aria-label="Filter files"
            value={filter()}
            onInput={(e) => setFilter(e.currentTarget.value)}
          />
        </label>
        <div class="review-list">
          <For each={groups()}>
            {(group) => (
              <div role="group" aria-label={group.folder || "Project root"}>
                <div class="review-group" data-tip-cut data-tip={group.folder || undefined}>
                  {group.folder || "/"}
                </div>
                <For each={group.files}>{(file) => <Row file={file} />}</For>
              </div>
            )}
          </For>
          <Show when={generated().length}>
            <div role="group" aria-label="Generated">
              <div class="review-group plain">Generated</div>
              <For each={generated()}>{(file) => <Row file={file} />}</For>
            </div>
          </Show>
          <Show when={!shown().length}>
            <p class="review-none">No files match.</p>
          </Show>
        </div>
        <footer class="review-progress">
          <span>
            {viewedCount()} of {props.pull.files.length} viewed
            <Show when={threadSummary(allThreads())}>{(summary) => ` · ${summary()}`}</Show>
          </span>
          <span class="review-bar" aria-hidden="true">
            <i style={{ width: `${props.pull.files.length ? (viewedCount() / props.pull.files.length) * 100 : 0}%` }} />
          </span>
        </footer>
      </aside>
      <Show when={current()} keyed>
        {(file) => (
          <FileDiffPane
            file={file}
            load={load}
            layout={layout()}
            beforeLabel={props.pull.base}
            afterLabel={props.pull.head}
            viewed={isViewed(file)}
            onViewed={(on) => markViewed(file, on)}
            nav={nav}
            threads={threadsFor(file.path)}
            showThread={showThread}
            onComment={(target) => {
              if (props.canComment) setDraft({ ...target, file: file.path });
            }}
          />
        )}
      </Show>
      <Show when={props.review.shown() && props.review.state()}>
        {(state) => (
          <ClaudeReviewPanel
            state={state()}
            placed={props.review.placed}
            decided={props.review.decided}
            busy={props.review.busy()}
            stopping={props.review.stopping()}
            offReason={props.canComment ? undefined : "This pull request is closed"}
            actions={findingActions}
            canShow={(finding) => props.pull.files.some((file) => file.path === finding.file)}
            onStop={() => void props.review.stop()}
            onContinue={(files) => void props.review.start(files)}
            onClose={props.review.close}
          />
        )}
      </Show>
      <DiffKeys root={() => root} nav={nav} />
    </div>
  );
}
