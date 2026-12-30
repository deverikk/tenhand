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
  type JSX,
} from "solid-js";
import { events, executeCommand, storedSettings } from "../../core";
import { CheckIcon, EmptyState } from "../../ui/EmptyState";
import { Busy, LoadNote, Skeleton } from "../../ui/Loading";
import type { OpenedSession, StartSession, StopSession } from "./feature";
import { isSessionMode } from "./modes";
import { userWrote } from "./linkedStore";
import { runs } from "./runs";
import { loadTranscript } from "./transcript";
import { diffFocus, matchFocus } from "./diffFocus";
import { Spinner } from "../../ui/Spinner";
import { askConfirm } from "../../ui/confirm";
import { discardAllConfirm, discardedText, isUncommitted, pathsOf, type Discarded, type Lines } from "./discard";
import { commentStops, createDiffNav, type DiffNav } from "./diffNav";
import { DiffKeys, DiffPosition } from "./DiffPosition";
import { MergeDiff } from "./MergeDiff";
import { PictureDiff, type PictureSide } from "./PictureDiff";
import { isDrawnFromText, pictureType } from "./comparePictures";
import { CommitDialog } from "./CommitDialog";
import { clockTime, type Checkpoints } from "./checkpoints";
import { ComparePicker } from "./ComparePicker";
import {
  canDiscardIn,
  emptyText,
  endsNow,
  partText,
  scopeText,
  turnFiles,
  turnStart,
  type Scope,
  type ScopedChanges,
} from "./compare";
import {
  afterPartText,
  commitPartRestText,
  commitRestText,
  committedText,
  fixHookPrompt,
  type Committed,
  type Uncommitted,
} from "./commit";
import { firstChoice, neverIncluded } from "./commitFiles";
import { baseName, isWithin, relativePath } from "./paths";
import { commentFile, commentsIn, repositoryOf, type Repository } from "./repositories";
import { sessionSettings } from "./sessionSettings";
import { MergeDialog } from "./MergeDialog";
import { mergedText, resolvePrompt, type MergeCheck, type Merged } from "./merge";
import { SessionMenu } from "./SessionMenu";
import { AskClaudeReview, ClaudeReviewPanel, InlineFinding, type FindingActions } from "./ClaudeReview";
import { findingKey, findingThread, placeNow, reviewable, type Finding, type Placed } from "./findings";
import { createClaudeReview } from "./claudeReviewFeature";
import { CommentCard, CommentComposer, MoreIcon, type CommentActions } from "./ReviewComments";
import {
  commentsMessage,
  countByFile,
  threadKey,
  threadsFor,
  type CommentTarget,
  type NewComment,
  type ReviewComment,
  type Thread,
} from "./comments";
import { sessionTitle, type SessionSummary } from "./history";
import {
  binaryLabel,
  comparedText,
  diffHold,
  parseReviewSettings,
  SPLIT_MIN_WIDTH,
  fileKey,
  fileName,
  filesText,
  fileTip,
  folderOf,
  groupByFolder,
  isBinary,
  isGenerated,
  matchesFilter,
  setViewed,
  totals,
  viewedFiles,
  type ChangedFile,
  type Changes,
  type DiffLayout,
  type FileVersions,
} from "./review";
import { FolderIcon } from "../../ui/commandIcons";
import { Segmented } from "../../ui/Segmented";
import { SelectMenu } from "../../ui/SelectMenu";
import "./ReviewPage.css";

const settings = storedSettings("tenhand.review", parseReviewSettings);

/** Side by side when there is room and the user chose it, otherwise one column. */
export function createDiffLayout(element: () => HTMLElement | undefined) {
  const narrow = createNarrow(element);
  return (): DiffLayout => (narrow() ? "unified" : settings.value().layout);
}

export const REVIEW_BESIDE_WIDTH = 1180;

export function createNarrow(element: () => HTMLElement | undefined, width = SPLIT_MIN_WIDTH) {
  const [narrow, setNarrow] = createSignal(false);
  onMount(() => {
    const el = element();
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      // A hidden pane measures 0; keep the last layout until it shows again.
      if (entry.contentRect.width > 0) setNarrow(entry.contentRect.width < width);
    });
    observer.observe(el);
    onCleanup(() => observer.disconnect());
  });
  return narrow;
}

interface Place {
  path: string;
  base: string | null;
  branch: string | null;
}

const BranchIcon = () => (
  <svg class="review-chip-icon" viewBox="0 0 16 16" aria-hidden="true">
    <circle cx="4.5" cy="3.5" r="1.6" />
    <circle cx="4.5" cy="12.5" r="1.6" />
    <circle cx="11.5" cy="4.5" r="1.6" />
    <path d="M4.5 5.1v5.8M11.5 6.1c0 3.4-7 2.4-7 4.8" />
  </svg>
);

const SearchIcon = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d="M7 11.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zM10.5 10.5 13.5 13.5" />
  </svg>
);

export const CommentIcon = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d="M3 4.5A1.5 1.5 0 0 1 4.5 3h7A1.5 1.5 0 0 1 13 4.5v5a1.5 1.5 0 0 1-1.5 1.5H7l-3 2.5V11A1.5 1.5 0 0 1 3 9.5z" />
  </svg>
);

const Tick = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d="M3.5 8.5l3 3 6-7" />
  </svg>
);

const NO_CHECKPOINTS = "Checkpoints are only kept for the session's own folder";
const MERGED = "The branch was merged and its worktree folder removed, so there's nothing left to compare.";
const GONE = "This session's worktree folder is gone, so there's nothing to compare.";

function placeOf(opened: OpenedSession): Place {
  return opened.worktree
    ? { path: opened.worktree, base: opened.worktreeBase, branch: opened.worktreeBranch }
    : { path: opened.cwd, base: null, branch: null };
}

export function Counts(props: { file: ChangedFile }) {
  return (
    <Show when={!isBinary(props.file)} fallback={<span class="review-muted">{binaryLabel(props.file)}</span>}>
      <Show when={props.file.added}>
        <span class="review-added">+{props.file.added}</span>
      </Show>
      <Show when={props.file.removed}>
        <span class="review-removed">−{props.file.removed}</span>
      </Show>
    </Show>
  );
}

export function ViewedBox(props: { on: boolean; label: string; onChange(on: boolean): void }) {
  return (
    <button
      type="button"
      role="checkbox"
      class="review-viewed"
      aria-checked={props.on}
      aria-label={props.label}
      onClick={(e) => {
        e.stopPropagation();
        props.onChange(!props.on);
      }}
    >
      <Show when={props.on}>
        <Tick />
      </Show>
    </button>
  );
}

const commentsText = (count: number) => `${count} ${count === 1 ? "comment" : "comments"}`;
const sendLabel = (count: number) => `Send ${commentsText(count)}`;

export function ReviewPage(props: {
  sessionId: string;
  /** Another git project among the session's extra folders; null is the session's own. */
  repository: string | null;
  onRepository(root: string | null): void;
  onFileCount?: (count: number | null) => void;
}) {
  let root: HTMLElement | undefined;
  const [opened, { refetch: refetchOpened }] = createResource(
    () => props.sessionId,
    (sessionId) => executeCommand<OpenedSession>("session.open", { sessionId }),
  );
  const [title, { refetch: refetchTitle }] = createResource(
    () => props.sessionId,
    async (id) => {
      const sessions = await executeCommand<SessionSummary[]>("session.list").catch(() => []);
      const found = sessions.find((session) => session.id === id);
      return found ? sessionTitle(found) : null;
    },
  );
  const own = createMemo(() => {
    const session = opened();
    return session && !session.worktreeGone ? placeOf(session) : null;
  });
  const place = createMemo(
    (): Place | null => own() && (props.repository ? { path: props.repository, base: null, branch: null } : own()),
  );
  const [repositories, { refetch: refetchRepositories }] = createResource(
    () => {
      const where = own();
      const { folders } = sessionSettings.of(props.sessionId);
      return where && folders.length ? { where, folders: [...folders] } : null;
    },
    ({ where, folders }) =>
      executeCommand<Repository[]>("project.changedRepositories", {
        places: [where, ...folders.map((path) => ({ path, base: null, branch: null }))],
      }).catch(() => []),
  );
  const others = () => {
    if (!own() || !sessionSettings.of(props.sessionId).folders.length) return [];
    return (repositories.latest ?? []).filter(({ path }) => path !== own()!.path);
  };
  const repositoryOptions = () => {
    const mine = own()?.path ?? "";
    const files = repositories.latest?.find(({ path }) => path === mine)?.files;
    return [
      { value: "", label: baseName(mine), note: files === undefined ? undefined : filesText(files) },
      ...others().map(({ root, files }) => ({ value: root, label: baseName(root), note: filesText(files) })),
    ];
  };
  createEffect(() => {
    const { repository } = props;
    if (repository && repositories.state === "ready" && !others().some(({ root }) => root === repository))
      props.onRepository(null);
  });
  const gone = () => opened()?.worktreeGone ?? false;
  const [sendError, setSendError] = createSignal("");
  const [scope, setScope] = createSignal<Scope>({ kind: "all" });
  createEffect(
    on(
      () => props.sessionId,
      () => setScope({ kind: "all" }),
      { defer: true },
    ),
  );
  const checkpoints = (path: string) =>
    executeCommand<Checkpoints>("session.checkpoints", { sessionId: props.sessionId, path });
  const compare = async (where: Place, scope: Scope): Promise<ScopedChanges> => {
    if (scope.kind === "all") return { ...(await executeCommand<Changes>("project.changedFiles", where)), scope };
    if (scope.kind === "uncommitted")
      return { ...(await executeCommand<Changes>("project.changedFiles", { ...where, base: null })), scope };
    const from = scope.kind === "turn" ? turnStart((await checkpoints(where.path)).checkpoints) : scope.from;
    if (!from) throw "There's no checkpoint of the last turn.";
    const between = { from: from.id, to: scope.kind === "checkpoints" ? scope.to?.id : undefined };
    const found = await executeCommand<Changes>("session.compareCheckpoints", { path: where.path, ...between });
    return { ...found, scope, between };
  };
  const [changes, { refetch }] = createResource(
    () => {
      const where = place();
      return where && { where, scope: scope() };
    },
    ({ where, scope }) =>
      compare(where, scope).catch((error: unknown) => {
        if (scope.kind === "all") throw error;
        setSendError(`Couldn't compare only a part: ${String(error)}`);
        setScope({ kind: "all" });
        return compare(where, { kind: "all" });
      }),
  );
  const shownScope = () => changes.latest?.scope ?? scope();
  const partial = () => shownScope().kind !== "all";

  const [pending] = createResource(
    () => {
      const path = place()?.path;
      return changes.latest && path ? { path, changes: changes.latest } : null;
    },
    ({ path }) =>
      executeCommand<Uncommitted>("project.uncommittedFiles", { path })
        .then((found) => found.files)
        .catch(() => []),
  );

  const refresh = () => {
    void refetchTitle();
    if (!changes.loading) void refetch();
    if (!repositories.loading) void refetchRepositories();
  };
  const sub = events.on("sidecar.event", ({ payload: event }) => {
    if (event.type === "sessions.changed") void refetchTitle();
    if (event.type === "session.ended" && event.payload.sessionId === props.sessionId) refresh();
  });
  addEventListener("focus", refresh);
  onCleanup(() => {
    sub.dispose();
    removeEventListener("focus", refresh);
  });

  const [comments, { mutate: setComments, refetch: refetchComments }] = createResource(
    () => props.sessionId,
    (sessionId) => executeCommand<ReviewComment[]>("review.listComments", { sessionId }),
  );
  const [draft, setDraft] = createSignal<(CommentTarget & { file: string }) | null>(null);
  /** Comments on removed lines count from the start of the branch, so they fit nowhere else. */
  const placedComments = () => {
    const all = commentsIn(comments.latest ?? [], props.repository);
    if (!partial()) return all;
    return endsNow(shownScope()) ? all.filter((c) => c.side === "new") : [];
  };
  const openComments = () => placedComments().filter((c) => c.status !== "addressed");
  const commentCounts = () => countByFile(openComments());
  const unsent = () => (comments.latest ?? []).filter((c) => c.status === "pending");
  const withAgent = () => (comments.latest ?? []).filter((c) => c.status === "sent");
  const replying = () => runs.running(props.sessionId);
  const stopping = () => runs.get(props.sessionId)?.stopping ?? false;
  const [sending, setSending] = createSignal(false);
  const commentsSub = events.on("review.commentsChanged", ({ payload }) => {
    if (payload.sessionId === props.sessionId) void refetchComments();
  });
  onCleanup(() => commentsSub.dispose());

  const beginTurn = async (session: OpenedSession, prompt: string) => {
    userWrote(props.sessionId);
    runs.begin(props.sessionId, prompt, session.folder);
    const mode = runs.get(props.sessionId)?.mode;
    try {
      await executeCommand("session.start", {
        sessionId: props.sessionId,
        cwd: session.folder,
        prompt,
        resume: true,
        permissionMode: isSessionMode(mode) ? mode : undefined,
        model: session.model ?? undefined,
        effort: session.effort ?? undefined,
      } satisfies StartSession);
    } catch (error) {
      runs.fail(props.sessionId, String(error));
      throw error;
    }
  };

  const askClaude = async (prompt: string) => {
    const session = opened();
    if (!session || replying()) return;
    try {
      await loadTranscript(props.sessionId, session);
      await beginTurn(session, prompt);
    } catch (error) {
      setSendError(`Couldn't ask Claude: ${String(error)}`);
    }
  };
  const askToResolve = (check: MergeCheck) => {
    setMerging(false);
    return askClaude(resolvePrompt(check));
  };
  const askToFixHook = (output: string) => {
    setCommitting(null);
    return askClaude(fixHookPrompt(output, props.repository));
  };

  const sendComments = async () => {
    const session = opened();
    const list = unsent();
    if (!session || !list.length || replying() || sending()) return;
    setSending(true);
    setSendError("");
    const ids = list.map((c) => c.id);
    try {
      await loadTranscript(props.sessionId, session);
      await executeCommand("review.sendComments", { ids });
      setComments((all) => all?.map((c) => (ids.includes(c.id) ? { ...c, status: "sent" } : c)));
      try {
        await beginTurn(session, commentsMessage(list));
      } catch (error) {
        await executeCommand("review.settleComments", { sessionId: props.sessionId });
        void refetchComments();
        throw error;
      }
    } catch (error) {
      setSendError(`Couldn't send the comments: ${String(error)}`);
    } finally {
      setSending(false);
    }
  };

  const stopReply = async () => {
    if (!replying() || stopping()) return;
    runs.setStopping(props.sessionId, true);
    try {
      await executeCommand("session.stop", { sessionId: props.sessionId } satisfies StopSession);
    } catch {
      runs.setStopping(props.sessionId, false);
    }
  };
  const commentActions: CommentActions = {
    async add(target, body) {
      const file = draft()?.file;
      if (!file) return;
      const added = await executeCommand<ReviewComment>("review.addComment", {
        sessionId: props.sessionId,
        file: commentFile(props.repository, file),
        ...target,
        body,
      } satisfies NewComment);
      setComments((list) => [...(list ?? []), added]);
      setDraft(null);
    },
    async edit(comment, body) {
      await executeCommand("review.editComment", { id: comment.id, body });
      setComments((list) => list?.map((c) => (c.id === comment.id ? { ...c, body: body.trim() } : c)));
    },
    async remove(comment) {
      await executeCommand("review.deleteComment", { id: comment.id }).catch(() => refetchComments());
      setComments((list) => list?.filter((c) => c.id !== comment.id));
    },
    cancelDraft: () => setDraft(null),
  };

  const claude = createClaudeReview(() => props.sessionId);
  const [asking, setAsking] = createSignal<{ x: number; y: number }>();
  const [closed, setClosed] = createSignal(false);
  createEffect(on([() => props.sessionId, () => !!claude.running()], () => setClosed(false)));
  const hasReview = () =>
    !props.repository && (!!claude.running() || !!claude.outcome() || claude.findings().length > 0);
  const showReview = () => hasReview() && (!!claude.running() || !closed());
  const openFindings = () => (props.repository ? [] : claude.findings().filter((finding) => finding.status === "open"));
  const changedFile = (path: string) => changes.latest?.files.find((file) => file.path === path);
  /** Where the code of each comment is now; empty while only a part is compared, which can't tell. */
  const [places] = createResource(
    () => {
      const now = changes.latest;
      const findings = openFindings();
      return now && now.scope.kind === "all" && findings.length ? { now, findings } : null;
    },
    async ({ now, findings }) => {
      const versions = new Map<string, FileVersions | null>();
      for (const path of new Set(findings.map((finding) => finding.file))) {
        const file = now.files.find((one) => one.path === path);
        versions.set(path, file ? await loadVersions(file).catch(() => null) : null);
      }
      return new Map(findings.map((finding) => [finding.id, placeNow(finding, versions.get(finding.file) ?? null)]));
    },
  );
  const placed = (finding: Finding): Placed =>
    places.latest?.get(finding.id) ?? { line: finding.line, endLine: finding.endLine, changed: false };
  const findingThreads = (path: string): Thread[] => {
    if (partial() && !endsNow(shownScope())) return [];
    return openFindings()
      .filter((finding) => finding.file === path && !(partial() && finding.side === "old"))
      .map((finding) => findingThread(finding, placed(finding)));
  };

  const [deciding, setDeciding] = createSignal(false);
  const [stoppingReview, setStoppingReview] = createSignal(false);
  createEffect(() => {
    if (!claude.running()) setStoppingReview(false);
  });
  const decide = async (run: () => Promise<void>) => {
    if (deciding()) return;
    setDeciding(true);
    setSendError("");
    try {
      await run();
    } catch (error) {
      setSendError(String(error));
    } finally {
      setDeciding(false);
      void refetchComments();
    }
  };
  const findingActions: FindingActions = {
    accept: (finding) => {
      const { line, endLine } = placed(finding);
      void decide(() => claude.accept(finding.id, line, endLine));
    },
    dismiss: (finding) => void decide(() => claude.dismiss(finding.id)),
    reopen: (finding) => void decide(() => claude.reopen(finding.id)),
    show: (finding) => {
      setFilter("");
      if (partial()) {
        setScope({ kind: "all" });
        diffFocus.request(finding.file);
      } else nav.show({ key: threadKey(findingThread(finding, placed(finding))), file: finding.file });
    },
  };
  const reviewWaits = () => {
    if (props.repository) return "Only for the session's own folder";
    if (claude.running()) return "Claude is already reviewing these changes";
    if (replying()) return "Claude is still replying in this session";
    if (workingHere()) return "Claude is working in this folder";
    if (partial()) return "Show everything first";
    return reviewable(files()).length ? undefined : "There's no text to review here";
  };
  const startReview = async (paths: string[], lookFor?: string) => {
    const where = place();
    if (!where || reviewWaits()) return;
    setAsking(undefined);
    setSendError("");
    try {
      await claude.ask({
        ...where,
        sessionId: props.sessionId,
        files: paths,
        lookFor,
        model: opened()?.model ?? undefined,
      });
    } catch (error) {
      setSendError(`Couldn't start the review: ${String(error)}`);
    }
  };
  const stopReview = async () => {
    setStoppingReview(true);
    await claude.stop().catch((error: unknown) => {
      setStoppingReview(false);
      setSendError(`Couldn't stop the review: ${String(error)}`);
    });
  };
  const closeReview = () => {
    setClosed(true);
    if (!openFindings().length) void claude.close().catch((error: unknown) => setSendError(String(error)));
  };

  const showThread = (thread: Thread) =>
    thread.kind === "comment" ? (
      <CommentCard comment={thread.comment} actions={commentActions} />
    ) : thread.kind === "external" ? (
      <Show when={claude.findings().find((finding) => findingKey(finding) === thread.key)}>
        {(finding) => (
          <InlineFinding finding={finding()} placed={placed(finding())} busy={deciding()} actions={findingActions} />
        )}
      </Show>
    ) : (
      <CommentComposer
        action="Add comment"
        onSave={(body) => commentActions.add(thread.target, body)}
        onCancel={commentActions.cancelDraft}
      />
    );

  const narrow = createNarrow(() => root);
  const stacked = createNarrow(() => root, REVIEW_BESIDE_WIDTH);
  const layout = (): DiffLayout => (narrow() ? "unified" : settings.value().layout);
  const [filter, setFilter] = createSignal("");
  const [selected, setSelected] = createSignal<string | null>(null);
  const [viewedTick, setViewedTick] = createSignal(0);

  const files = () => changes.latest?.files ?? [];
  const counted = () => files().filter((file) => !isGenerated(file));
  createEffect(() => {
    if (props.repository) return;
    if (!changes.latest) props.onFileCount?.(null);
    else if (!partial()) props.onFileCount?.(counted().length);
  });
  const generated = () => files().filter(isGenerated);
  const sum = () => totals(counted());
  const placeKey = () => {
    const path = place()?.path ?? "";
    const between = changes.latest?.between;
    return partial() ? [path, shownScope().kind, between?.from, between?.to].join("|") : path;
  };
  const viewed = createMemo(() => {
    viewedTick();
    return viewedFiles(placeKey(), files());
  });
  const isViewed = (file: ChangedFile) => viewed().has(fileKey(file));
  const markViewed = (file: ChangedFile, on: boolean) => {
    setViewed(placeKey(), file, on);
    setViewedTick((n) => n + 1);
  };
  const viewedCount = () => counted().filter(isViewed).length;
  const [committing, setCommitting] = createSignal<{ only?: ReadonlySet<string> } | null>(null);
  const [committed, setCommitted] = createSignal<Committed | null>(null);
  const [undoingCommit, setUndoingCommit] = createSignal(false);
  const [commitMenu, setCommitMenu] = createSignal<{
    at: { x: number; y: number };
    trigger: HTMLElement;
    viewed: ReadonlySet<string>;
    all: number;
  }>();
  /** Seeing a part of a file's changes isn't having read the file. */
  const viewedPaths = () => new Set((partial() ? [] : files()).filter(isViewed).map((file) => file.path));
  const workingHere = () => {
    const path = place()?.path;
    return !!path && runs.ids().some((id) => runs.running(id) && isWithin(runs.get(id)?.workingIn ?? "", path));
  };
  /** Offers only the files already read, when that is some but not all of them. */
  const startCommit = async (trigger: HTMLElement) => {
    const path = place()?.path;
    if (commitMenu()) return setCommitMenu(undefined);
    if (!path || !viewedPaths().size) return setCommitting({});
    const found = await executeCommand<Uncommitted>("project.uncommittedFiles", {
      path,
      sessionId: props.repository ? undefined : props.sessionId,
    }).catch(() => null);
    const viewed = found && firstChoice(found.files, neverIncluded(found.project), viewedPaths()).ticked;
    if (!found || !viewed?.size || viewed.size === found.files.length) return setCommitting({});
    const box = trigger.getBoundingClientRect();
    setCommitMenu({ trigger, viewed, all: found.files.length, at: { x: box.right - 240, y: box.bottom + 4 } });
  };
  const [merging, setMerging] = createSignal(false);
  const [merged, setMerged] = createSignal<Merged | null>(null);
  const [undoing, setUndoing] = createSignal(false);
  const [moreMenu, setMoreMenu] = createSignal<{ at: { x: number; y: number }; trigger: HTMLElement }>();
  const openMore = (trigger: HTMLElement) => {
    const box = trigger.getBoundingClientRect();
    setMoreMenu(moreMenu() ? undefined : { trigger, at: { x: box.right - 210, y: box.bottom + 4 } });
  };
  const onMerged = (result: Merged) => {
    setMerging(false);
    setCommitted(null);
    setMerged(result);
    void refetchOpened();
  };
  const undoMerge = async () => {
    const done = merged();
    if (!done || undoing()) return;
    setUndoing(true);
    try {
      await executeCommand("project.undoMerge", { merged: done });
      setMerged(null);
      void refetchOpened();
    } catch (error) {
      setSendError(`Couldn't undo the merge: ${String(error)}`);
    } finally {
      setUndoing(false);
    }
  };
  const onCommitted = (done: Committed) => {
    setCommitting(null);
    setCommitted(done);
    refresh();
  };
  const undoCommit = async () => {
    const done = committed();
    if (!done || undoingCommit()) return;
    setUndoingCommit(true);
    try {
      await executeCommand("project.undoCommit", { path: done.path, sha: done.sha, before: done.before });
      setCommitted(null);
      refresh();
    } catch (error) {
      setSendError(`Couldn't undo the commit: ${String(error)}`);
    } finally {
      setUndoingCommit(false);
    }
  };

  const [discarded, setDiscarded] = createSignal<{ done: Discarded; text: string } | null>(null);
  const [discarding, setDiscarding] = createSignal(false);
  const discardWaits = () => {
    if (replying()) return "Claude is still replying in this session";
    if (workingHere()) return "Claude is working in this folder";
    return discarding() ? "Discarding" : undefined;
  };
  const discardOff = (file: ChangedFile) =>
    isUncommitted(file, pending.latest ?? []) ? discardWaits() : "These changes are already committed";
  const discard = async (text: string, run: () => Promise<Discarded>) => {
    if (discardWaits()) return;
    setDiscarding(true);
    setSendError("");
    try {
      setDiscarded({ done: await run(), text });
      setCommitted(null);
    } catch (error) {
      setSendError(String(error));
    } finally {
      setDiscarding(false);
      refresh();
    }
  };
  const discardFile = (file: ChangedFile) =>
    discard(discardedText(file), () =>
      executeCommand("project.discardFiles", {
        sessionId: props.sessionId,
        path: place()!.path,
        files: pathsOf(file),
        label: `Before discarding ${fileName(file.path)}`,
      }),
    );
  const discardLines = (file: ChangedFile, lines: Lines, shown: string) =>
    discard(`Discarded 1 change in ${fileName(file.path)}.`, () =>
      executeCommand("project.discardLines", {
        sessionId: props.sessionId,
        path: place()!.path,
        file: file.path,
        shown,
        lines,
        label: `Before discarding a change in ${fileName(file.path)}`,
      }),
    );
  const discardAll = async () => {
    const count = pending.latest?.length ?? 0;
    if (!count || !(await askConfirm(discardAllConfirm(count)))) return;
    await discard(`Discarded ${filesText(count)}.`, () =>
      executeCommand("project.discardFiles", {
        sessionId: props.sessionId,
        path: place()!.path,
        label: `Before discarding ${filesText(count)}`,
      }),
    );
  };
  const undoDiscard = async () => {
    const last = discarded();
    if (!last || discardWaits()) return;
    setDiscarding(true);
    try {
      await executeCommand("project.undoDiscard", { path: place()!.path, discarded: last.done });
    } catch (error) {
      setSendError(String(error));
    } finally {
      setDiscarded(null);
      setDiscarding(false);
      refresh();
    }
  };

  const loadVersions = (file: ChangedFile) => {
    const { between, commit } = changes.latest!;
    const asked = { path: place()!.path, file: file.path, oldFile: file.oldPath, status: file.status };
    return between
      ? executeCommand<FileVersions>("session.checkpointVersions", { ...asked, ...between })
      : executeCommand<FileVersions>("project.fileVersions", { ...asked, commit });
  };
  const readPicture = (file: ChangedFile, side: PictureSide) => {
    const { between, commit } = changes.latest!;
    const name = side === "before" ? (file.oldPath ?? file.path) : file.path;
    const at = side === "before" ? (between ? { checkpoint: between.from } : { commit }) : { checkpoint: between?.to };
    return executeCommand<ArrayBuffer>("project.comparedPicture", { path: place()!.path, file: name, ...at });
  };
  const beforeLabel = () => {
    const shown = shownScope();
    if (shown.kind === "turn") return "Before the last turn";
    if (shown.kind === "checkpoints") return clockTime(shown.from.at);
    return changes.latest?.base ?? "Last commit";
  };
  const afterLabel = () => {
    const shown = shownScope();
    if (shown.kind === "checkpoints" && shown.to) return clockTime(shown.to.at);
    return changes.latest?.branch ?? "This folder";
  };
  const startComment = (target: CommentTarget, file: string) => {
    if (partial() && (target.side === "old" || !endsNow(shownScope())))
      return setSendError(
        target.side === "old"
          ? "Show everything to comment on a removed line."
          : "These lines are from an earlier point. Compare with now to comment on them.",
      );
    setDraft({ ...target, file });
  };

  const [compareMenu, setCompareMenu] = createSignal<{
    at: { x: number; y: number };
    trigger: HTMLElement;
    saved: Checkpoints;
  }>();
  const [picking, setPicking] = createSignal<{ at: { x: number; y: number }; saved: Checkpoints }>();
  const openCompare = async (trigger: HTMLElement) => {
    const path = place()?.path;
    if (compareMenu()) return setCompareMenu(undefined);
    if (!path) return;
    const saved = await checkpoints(path).catch(() => ({ checkpoints: [], nowFiles: 0 }));
    const box = trigger.getBoundingClientRect();
    setCompareMenu({ trigger, saved, at: { x: box.left - 8, y: box.bottom + 4 } });
  };
  const compareActions = ({ at, saved }: { at: { x: number; y: number }; saved: Checkpoints }) => {
    const icon = (kind: Scope["kind"]) => (scope().kind === kind ? <Tick /> : undefined);
    const inTurn = turnFiles(saved);
    const base = place()?.base;
    return [
      ...(base
        ? [
            {
              label: "Everything on this branch",
              note: `with ${base}`,
              icon: icon("all"),
              run: () => setScope({ kind: "all" }),
            },
          ]
        : []),
      {
        label: "Only the last turn",
        note: inTurn === null ? undefined : filesText(inTurn),
        icon: icon("turn"),
        disabledReason: props.repository
          ? NO_CHECKPOINTS
          : turnStart(saved.checkpoints)
            ? undefined
            : "No message was sent in this session yet",
        run: () => setScope({ kind: "turn" }),
      },
      {
        label: "Not committed yet",
        note: filesText(pending.latest?.length ?? 0),
        icon: icon(base ? "uncommitted" : "all"),
        run: () => setScope({ kind: base ? "uncommitted" : "all" }),
      },
      {
        label: "Two checkpoints…",
        separated: true,
        icon: icon("checkpoints"),
        disabledReason: props.repository
          ? NO_CHECKPOINTS
          : saved.checkpoints.length
            ? undefined
            : "This session has no checkpoints yet",
        run: () => setPicking({ at, saved }),
      },
    ];
  };

  const shownGroups = () => groupByFolder(counted().filter((file) => matchesFilter(file, filter())));
  const shownGenerated = () => generated().filter((file) => matchesFilter(file, filter()));
  const order = () => [...shownGroups().flatMap((group) => group.files), ...shownGenerated()];
  const current = () => files().find((file) => file.path === selected()) ?? null;

  createEffect(() => {
    const wanted = diffFocus.path();
    if (wanted && others().length) {
      const root = repositoryOf(wanted, others());
      if (root !== props.repository) return props.onRepository(root);
      if (root) return focusOn(relativePath(wanted, root));
    } else if (wanted && props.repository) return;
    focusOn(wanted);
  });
  function focusOn(wanted: string | null) {
    const file = wanted ? matchFocus(files(), wanted) : undefined;
    if (wanted && !file && partial()) setScope({ kind: "all" });
    if (!file) return;
    diffFocus.clear();
    setFilter("");
    setSelected(file.path);
  }

  createEffect(() => {
    const list = order();
    if (!list.length) return;
    if (!list.some((file) => file.path === selected())) setSelected(list[0].path);
  });

  const nav = createDiffNav({
    files: order,
    selected,
    select: setSelected,
    isViewed,
    markViewed,
    comments: createMemo(() =>
      commentStops(order(), (path) => [...threadsFor(openComments(), path, null), ...findingThreads(path)]),
    ),
  });

  let list!: HTMLDivElement;
  const onListKeyDown = (e: KeyboardEvent) => {
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const all = order();
    const at = all.findIndex((file) => file.path === selected());
    const next = all[Math.min(all.length - 1, Math.max(0, at + step))];
    if (!next) return;
    setSelected(next.path);
    list.querySelector<HTMLButtonElement>(`[data-file="${CSS.escape(next.path)}"]`)?.focus();
  };

  const Row = (rowProps: { file: ChangedFile }) => (
    <div
      class="review-row"
      classList={{ current: rowProps.file.path === selected(), generated: isGenerated(rowProps.file) }}
    >
      <button
        type="button"
        class="review-file"
        data-file={rowProps.file.path}
        aria-current={rowProps.file.path === selected() ? "true" : undefined}
        tabIndex={rowProps.file.path === selected() ? 0 : -1}
        data-tip={fileTip(rowProps.file)}
        onClick={() => setSelected(rowProps.file.path)}
      >
        <span class={`review-status s-${rowProps.file.status}`} aria-label={fileTip(rowProps.file).split("\n")[1]}>
          {rowProps.file.status}
        </span>
        <span class="review-name">{fileName(rowProps.file.path)}</span>
        <span class="review-counts">
          <Show when={commentCounts().get(rowProps.file.path)}>
            {(count) => (
              <span class="review-cc" aria-label={`${count()} ${count() === 1 ? "comment" : "comments"}`}>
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

  return (
    <section class="review" ref={root}>
      <div class="review-top">
        <header class="review-head">
          <div class="review-title">
            <h1 data-tip-cut data-tip={title() ?? undefined}>
              Review changes
            </h1>
            <div class="review-sub">
              <Show when={changes.latest} fallback={<Skeleton width="260px" />}>
                {(shown) => (
                  <>
                    <span class="review-chip" data-tip={title() ?? undefined}>
                      <BranchIcon />
                      <b>{shown().branch ?? "Detached"}</b>
                    </span>
                    <span>{filesText(counted().length)}</span>
                    <span class="review-mono">
                      <span class="review-added">+{sum().added}</span>{" "}
                      <span class="review-removed">−{sum().removed}</span>
                    </span>
                    <button
                      type="button"
                      class="menu-trigger review-compare"
                      aria-haspopup="menu"
                      aria-expanded={!!compareMenu()}
                      aria-label={`What to compare: ${partial() ? scopeText(shownScope()) : comparedText(shown())}`}
                      onClick={(event) => void openCompare(event.currentTarget)}
                    >
                      <span>{partial() ? scopeText(shownScope()) : comparedText(shown())}</span>
                      <svg class="menu-chevron" viewBox="0 0 16 16" aria-hidden="true">
                        <path d="M4 6l4 4 4-4" />
                      </svg>
                    </button>
                  </>
                )}
              </Show>
            </div>
          </div>
          <Show when={others().length}>
            <SelectMenu
              below
              label="Folder to review"
              value={props.repository ?? ""}
              text={baseName(place()?.path ?? "")}
              icon={() => <FolderIcon />}
              options={repositoryOptions()}
              onSelect={(root) => props.onRepository(root || null)}
            />
          </Show>
          <Show when={place() && files().length}>
            <button
              type="button"
              class="review-button"
              disabled={replying()}
              data-tip={replying() ? "Claude is still replying in this session" : "Ctrl+Enter commits in the dialog"}
              onClick={(event) => void startCommit(event.currentTarget)}
            >
              Commit…
            </button>
          </Show>
          <Show
            when={
              place() &&
              ((opened()?.worktree && !props.repository) || pending.latest?.length || files().length || hasReview())
            }
          >
            <button
              type="button"
              class="review-button review-more"
              aria-label="More review actions"
              aria-haspopup="menu"
              aria-expanded={!!moreMenu()}
              onClick={(event) => openMore(event.currentTarget)}
            >
              <MoreIcon />
            </button>
          </Show>
          <Show when={unsent().length && !(replying() && withAgent().length)}>
            <button
              type="button"
              class="review-send"
              disabled={sending() || replying() || !opened()}
              data-tip={replying() ? "Claude is still replying in this session" : undefined}
              onClick={() => void sendComments()}
            >
              <Show when={sending()} fallback={<CommentIcon />}>
                <Spinner />
              </Show>
              {sendLabel(unsent().length)}
            </button>
          </Show>
          <Show when={!narrow()}>
            <Segmented
              label="Diff layout"
              value={settings.value().layout}
              onChange={(next) => settings.update({ layout: next })}
              options={[
                { value: "split", label: "Split" },
                { value: "unified", label: "Unified" },
              ]}
            />
          </Show>
        </header>
        <Show when={replying() && withAgent().length}>
          <div class="review-banner" role="status">
            <Spinner />
            <b>{stopping() ? "Stopping Claude" : `Claude is working on ${commentsText(withAgent().length)}`}</b>
            <span class="review-gap" />
            <button type="button" class="review-button quiet" disabled={stopping()} onClick={() => void stopReply()}>
              Stop
            </button>
          </div>
        </Show>
        <Show when={committed()}>
          {(done) => (
            <div class="review-banner" role="status">
              <span class="review-added">✓</span>
              <span>
                {committedText(done())}
                {done().before ? ", now" : " as"} <code class="review-mono">{done().sha}</code>
                {changes.latest?.branch ? ` ${done().before ? "on" : "to"} ${changes.latest.branch}` : ""}.
                <Show when={afterPartText(done())}>{(text) => <> {text()}.</>}</Show> Nothing was pushed.
              </span>
              <span class="review-gap" />
              <button
                type="button"
                class="review-button quiet"
                disabled={undoingCommit() || replying()}
                onClick={() => void undoCommit()}
              >
                Undo
              </button>
              <Show when={!done().hookAdded?.length && done().partly}>
                {(partly) => (
                  <button
                    type="button"
                    class="review-button quiet"
                    disabled={replying()}
                    onClick={() => setCommitting({ only: new Set(partly().leftIn) })}
                  >
                    {commitPartRestText(partly().left)}
                  </button>
                )}
              </Show>
              <Show when={(done().hookAdded?.length || !done().partly) && done().left}>
                {(left) => (
                  <button
                    type="button"
                    class="review-button quiet"
                    disabled={replying()}
                    onClick={() => setCommitting({})}
                  >
                    {commitRestText(left())}
                  </button>
                )}
              </Show>
              <button type="button" class="review-button quiet" onClick={() => setCommitted(null)}>
                Dismiss
              </button>
            </div>
          )}
        </Show>
        <Show when={discarded()}>
          {(last) => (
            <div class="review-banner" role="status">
              <span>{last().text}</span>
              <span class="review-gap" />
              <button
                type="button"
                class="review-button quiet"
                disabled={!!discardWaits()}
                data-tip={discardWaits()}
                onClick={() => void undoDiscard()}
              >
                Undo
              </button>
              <button type="button" class="review-button quiet" onClick={() => setDiscarded(null)}>
                Dismiss
              </button>
            </div>
          )}
        </Show>
        <Show when={merged()}>
          {(done) => (
            <div class="review-banner" role="status">
              <span class="review-added">✓</span>
              <span>{mergedText(done())} Nothing was pushed.</span>
              <span class="review-gap" />
              <button type="button" class="review-button quiet" disabled={undoing()} onClick={() => void undoMerge()}>
                Undo
              </button>
            </div>
          )}
        </Show>
        <Show when={partial() && changes.latest}>
          {(shown) => (
            <div class="review-banner" role="status">
              <span>{partText(shown())}</span>
              <span class="review-gap" />
              <button type="button" class="review-button quiet" onClick={() => setScope({ kind: "all" })}>
                Show everything
              </button>
            </div>
          )}
        </Show>
        <Show when={sendError()}>
          <div class="review-banner error" role="alert">
            <span>{sendError()}</span>
            <span class="review-gap" />
            <button type="button" class="review-button quiet" onClick={() => setSendError("")}>
              Dismiss
            </button>
          </div>
        </Show>
      </div>

      <Switch>
        <Match when={opened.error || gone() || (changes.error && !changes.latest)}>
          <div class="review-note">
            <LoadNote
              failed
              title="Couldn't read the changes"
              body={gone() ? (merged() ? MERGED : GONE) : String(opened.error ?? changes.error)}
              onRetry={() => void (opened.error ? refetchOpened() : refetch())}
            />
          </div>
        </Match>
        <Match when={changes.latest && !files().length}>
          <EmptyState
            class="review-empty"
            icon={<CheckIcon />}
            title={partial() ? "No changes" : "No changes yet"}
            body={
              partial()
                ? emptyText(shownScope())
                : `Nothing in this folder differs ${changes.latest?.base ? `from ${changes.latest.base}` : "from the last commit"}.`
            }
          />
        </Match>
        <Match when={changes.latest}>
          <div class="review-body" classList={{ "with-claude": showReview(), stacked: stacked() }}>
            <aside class="review-files" aria-label="Changed files">
              <label class="review-filter">
                <SearchIcon />
                <input
                  type="text"
                  placeholder="Filter files"
                  aria-label="Filter files"
                  value={filter()}
                  onInput={(e) => setFilter(e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape" && filter()) {
                      e.stopPropagation();
                      setFilter("");
                    }
                  }}
                />
              </label>
              <div class="review-list" ref={list} onKeyDown={onListKeyDown}>
                <For each={shownGroups()}>
                  {(group) => (
                    <div role="group" aria-label={group.folder || "Project root"}>
                      <div class="review-group" data-tip-cut data-tip={group.folder || undefined}>
                        {group.folder || "/"}
                      </div>
                      <For each={group.files}>{(file) => <Row file={file} />}</For>
                    </div>
                  )}
                </For>
                <Show when={shownGenerated().length}>
                  <div role="group" aria-label="Generated">
                    <div class="review-group plain">Generated</div>
                    <For each={shownGenerated()}>{(file) => <Row file={file} />}</For>
                  </div>
                </Show>
                <Show when={!order().length}>
                  <p class="review-none">No files match.</p>
                </Show>
              </div>
              <footer class="review-progress">
                <span>
                  {viewedCount()} of {counted().length} viewed
                </span>
                <span class="review-bar" aria-hidden="true">
                  <i style={{ width: `${counted().length ? (viewedCount() / counted().length) * 100 : 0}%` }} />
                </span>
              </footer>
            </aside>
            <Show when={current()} keyed>
              {(file) => (
                <FileDiffPane
                  file={file}
                  load={loadVersions}
                  picture={(side) => readPicture(file, side)}
                  layout={layout()}
                  beforeLabel={beforeLabel()}
                  afterLabel={afterLabel()}
                  viewed={isViewed(file)}
                  onViewed={(on) => markViewed(file, on)}
                  nav={nav}
                  threads={[...threadsFor(placedComments(), file.path, draft()), ...findingThreads(file.path)]}
                  showThread={showThread}
                  onComment={(target) => startComment(target, file.path)}
                  discard={
                    canDiscardIn(shownScope())
                      ? {
                          offReason: discardOff(file),
                          waits: discardWaits(),
                          file: () => void discardFile(file),
                          lines: (lines, shown) => void discardLines(file, lines, shown),
                          find: () =>
                            executeCommand<Lines[]>("project.uncommittedLines", {
                              path: place()!.path,
                              file: file.path,
                            }).catch(() => []),
                        }
                      : undefined
                  }
                />
              )}
            </Show>
            <Show when={showReview() && claude.state()}>
              {(state) => (
                <ClaudeReviewPanel
                  state={state()}
                  placed={placed}
                  comments={commentsIn(comments.latest ?? [], null)}
                  busy={deciding()}
                  stopping={stoppingReview()}
                  offReason={reviewWaits()}
                  actions={findingActions}
                  canShow={(finding) => partial() || !!changedFile(finding.file)}
                  onStop={() => void stopReview()}
                  onContinue={(paths) => void startReview(paths)}
                  onClose={closeReview}
                />
              )}
            </Show>
          </div>
        </Match>
        <Match when={true}>
          <Busy label="Reading the changes" class="review-loading">
            <div class="review-body">
              <div class="review-files skeletons">
                <For each={[70, 55, 80, 60, 45]}>{(width) => <Skeleton width={`${width}%`} />}</For>
              </div>
              <div />
            </div>
          </Busy>
        </Match>
      </Switch>
      <DiffKeys root={() => root} nav={nav} />
      <Show when={compareMenu()} keyed>
        {(shown) => (
          <SessionMenu
            label="Compare"
            heading
            at={shown.at}
            trigger={shown.trigger}
            actions={compareActions(shown)}
            onClose={(refocus) => {
              setCompareMenu(undefined);
              if (refocus) shown.trigger.focus();
            }}
          />
        )}
      </Show>
      <Show when={picking()}>
        {(shown) => (
          <ComparePicker
            checkpoints={shown().saved}
            at={shown().at}
            onClose={() => setPicking(undefined)}
            onCompare={(picked) => {
              setPicking(undefined);
              setScope({ kind: "checkpoints", ...picked });
            }}
          />
        )}
      </Show>
      <Show when={moreMenu()}>
        {(shown) => {
          const at = shown().at;
          return (
            <SessionMenu
              label="More review actions"
              at={shown().at}
              trigger={shown().trigger}
              actions={[
                {
                  label: "Ask Claude to review…",
                  disabledReason: reviewWaits(),
                  run: () => setAsking(at),
                },
                ...(hasReview() && !showReview()
                  ? [{ label: "Show Claude's review", run: () => setClosed(false) }]
                  : []),
                ...(opened()?.worktree && !props.repository
                  ? [
                      {
                        label: "Merge into main…",
                        separated: true,
                        disabledReason: replying()
                          ? "Claude is still replying in this session"
                          : claude.running()
                            ? "Claude is reviewing these changes"
                            : undefined,
                        run: () => setMerging(true),
                      },
                    ]
                  : []),
                {
                  label: "Discard all changes…",
                  separated: true,
                  disabledReason: pending.latest?.length ? discardWaits() : "Everything here is already committed",
                  run: () => void discardAll(),
                },
              ]}
              onClose={(refocus) => {
                const trigger = shown().trigger;
                setMoreMenu(undefined);
                if (refocus) trigger.focus();
              }}
            />
          );
        }}
      </Show>
      <Show when={asking()}>
        {(at) => {
          const all = reviewable(files());
          return (
            <AskClaudeReview
              at={at()}
              all={all.map((file) => file.path)}
              unviewed={all.filter((file) => !isViewed(file)).map((file) => file.path)}
              onBranch={!!changes.latest?.base}
              model={opened()?.model ?? null}
              onClose={() => setAsking(undefined)}
              onStart={(paths, lookFor) => void startReview(paths, lookFor || undefined)}
            />
          );
        }}
      </Show>
      <Show when={merging() && place()}>
        {(where) => (
          <MergeDialog
            path={where().path}
            onClose={() => setMerging(false)}
            onMerged={onMerged}
            onCommit={() => {
              setMerging(false);
              setCommitting({});
            }}
            onResolve={opened() && !replying() ? (check) => void askToResolve(check) : undefined}
          />
        )}
      </Show>
      <Show when={commitMenu()} keyed>
        {(shown) => (
          <SessionMenu
            label="What to commit"
            at={shown.at}
            trigger={shown.trigger}
            actions={[
              {
                label: `Commit ${shown.viewed.size} viewed ${shown.viewed.size === 1 ? "file" : "files"}…`,
                run: () => setCommitting({ only: shown.viewed }),
              },
              { label: `Commit all ${shown.all} files…`, run: () => setCommitting({}) },
            ]}
            onClose={(refocus) => {
              const trigger = shown.trigger;
              setCommitMenu(undefined);
              if (refocus) trigger.focus();
            }}
          />
        )}
      </Show>
      <Show when={place() && committing()}>
        {(start) => (
          <CommitDialog
            path={place()!.path}
            sessionId={props.repository ? undefined : props.sessionId}
            viewed={viewedPaths()}
            only={start().only}
            working={workingHere()}
            onClose={() => setCommitting(null)}
            onCommitted={onCommitted}
            onFix={opened() && !replying() ? (output) => void askToFixHook(output) : undefined}
          />
        )}
      </Show>
    </section>
  );
}

export function FileDiffPane(props: {
  file: ChangedFile;
  load(file: ChangedFile): Promise<FileVersions>;
  picture?(side: PictureSide): Promise<ArrayBuffer>;
  layout: DiffLayout;
  beforeLabel: string;
  afterLabel: string;
  viewed: boolean;
  onViewed(on: boolean): void;
  threads: Thread[];
  showThread(thread: Thread): JSX.Element;
  onComment(target: CommentTarget): void;
  nav?: DiffNav;
  discard?: {
    offReason?: string;
    waits?: string;
    file(): void;
    lines(lines: Lines, shown: string): void;
    find(): Promise<Lines[]>;
  };
}) {
  const [menu, setMenu] = createSignal<{ at: { x: number; y: number }; trigger: HTMLElement }>();
  const openMenu = (trigger: HTMLElement) => {
    const box = trigger.getBoundingClientRect();
    setMenu(menu() ? undefined : { trigger, at: { x: box.right - 210, y: box.bottom + 4 } });
  };
  const [uncommitted] = createResource(
    () => (props.file.status === "M" && props.discard) || null,
    (discard) => discard.find(),
  );
  const [showGenerated, setShowGenerated] = createSignal(false);
  const wanted = () => !isGenerated(props.file) || showGenerated();
  const [versions, { refetch }] = createResource(
    () => wanted() && !isBinary(props.file) && props.file,
    (file) => props.load(file),
  );
  createEffect(() => props.nav?.setLoading(versions.loading));
  const [showHeld, setShowHeld] = createSignal(false);
  const text = () => {
    const shown = versions();
    return shown && !shown.binary && !shown.tooBig ? shown : null;
  };
  const held = () => {
    const shown = text();
    return shown && !showHeld() ? diffHold(props.file, shown) : null;
  };
  const folder = () => folderOf(props.file.path);
  const [asCode, setAsCode] = createSignal(false);
  const fromText = () => isDrawnFromText(props.file.path);
  const picture = () => {
    const shown = pictureType(props.file.path) && (isBinary(props.file) || (fromText() && !asCode()));
    return shown ? props.picture : undefined;
  };
  const PictureOrCode = () => (
    <Segmented
      label="Show as"
      value={asCode() ? "code" : "picture"}
      onChange={(next) => setAsCode(next === "code")}
      options={[
        { value: "picture", label: "Picture" },
        { value: "code", label: "Code" },
      ]}
    />
  );

  return (
    <section class="review-diff" aria-label={`Diff of ${props.file.path}`}>
      <header class="review-diff-head">
        <span class="review-path" data-tip-cut data-tip={props.file.path}>
          <Show when={folder()}>
            <span>{folder()}/</span>
          </Show>
          {fileName(props.file.path)}
        </span>
        <span class="review-mono">
          <Counts file={props.file} />
        </span>
        <span class="review-gap" />
        <Show when={props.picture && fromText() && asCode()}>
          <PictureOrCode />
        </Show>
        <Show when={props.nav}>{(nav) => <DiffPosition nav={nav()} />}</Show>
        <label class="review-viewed-label">
          <ViewedBox on={props.viewed} label="Viewed" onChange={(on) => props.onViewed(on)} />
          <span aria-hidden="true">Viewed</span>
        </label>
        <Show when={props.discard}>
          <button
            type="button"
            class="review-button review-more"
            aria-label={`More actions for ${fileName(props.file.path)}`}
            aria-haspopup="menu"
            aria-expanded={!!menu()}
            onClick={(event) => openMenu(event.currentTarget)}
          >
            <MoreIcon />
          </button>
        </Show>
        <Show when={menu()}>
          {(shown) => (
            <SessionMenu
              label="File actions"
              at={shown().at}
              trigger={shown().trigger}
              actions={[
                {
                  label: "Discard changes in this file",
                  disabledReason: props.discard?.offReason,
                  run: () => props.discard?.file(),
                },
              ]}
              onClose={(refocus) => {
                const trigger = shown().trigger;
                setMenu(undefined);
                if (refocus) trigger.focus();
              }}
            />
          )}
        </Show>
      </header>
      <div class="review-diff-body">
        <Switch>
          <Match when={!wanted()}>
            <div class="review-hold">
              <span>Generated file. Its diff is hidden to keep the review short.</span>
              <button type="button" class="review-button" onClick={() => setShowGenerated(true)}>
                Show diff
              </button>
            </div>
          </Match>
          <Match when={picture()}>
            {(read) => (
              <PictureDiff
                path={props.file.path}
                status={props.file.status}
                read={read()}
                mode={settings.value().pictures}
                onMode={(pictures) => settings.update({ pictures })}
                extra={fromText() && !isBinary(props.file) ? <PictureOrCode /> : undefined}
              />
            )}
          </Match>
          <Match when={isBinary(props.file) || versions()?.binary}>
            <div class="review-hold">
              <span>
                {binaryLabel(props.file) === "image" && !pictureType(props.file.path)
                  ? "Pictures like this one can't be shown here."
                  : `This is ${binaryLabel(props.file) === "image" ? "a picture" : "a binary file"}, so there are no lines to compare.`}
              </span>
            </div>
          </Match>
          <Match when={versions()?.tooBig}>
            <div class="review-hold">
              <span>This file is too big to show here.</span>
            </div>
          </Match>
          <Match when={versions.error}>
            <div class="review-note">
              <LoadNote
                failed
                title="Couldn't read this file"
                body={String(versions.error)}
                onRetry={() => void refetch()}
              />
            </div>
          </Match>
          <Match when={held()}>
            {(hold) => (
              <div class="review-hold">
                <span>
                  {(() => {
                    const shown = hold();
                    return shown.kind === "large"
                      ? `${shown.lines.toLocaleString()} lines changed. Big diffs wait for a click so the window stays quick.`
                      : "Only whitespace changed in this file.";
                  })()}
                </span>
                <button type="button" class="review-button" onClick={() => setShowHeld(true)}>
                  {hold().kind === "large" ? "Load diff" : "Show"}
                </button>
              </div>
            )}
          </Match>
          <Match when={text()} keyed>
            {(shown) => (
              <Show when={props.layout} keyed>
                {(layout) => (
                  <MergeDiff
                    path={props.file.path}
                    before={shown.before ?? ""}
                    after={shown.after ?? ""}
                    layout={layout}
                    beforeLabel={props.beforeLabel}
                    afterLabel={props.afterLabel}
                    threads={props.threads}
                    showThread={props.showThread}
                    onComment={props.onComment}
                    nav={props.nav}
                    discard={
                      uncommitted.latest?.length
                        ? {
                            lines: uncommitted.latest,
                            offReason: props.discard?.waits,
                            run: (lines) => props.discard?.lines(lines, shown.after ?? ""),
                          }
                        : undefined
                    }
                  />
                )}
              </Show>
            )}
          </Match>
          <Match when={versions.loading}>
            <Busy label="Reading the file" class="review-hold">
              <Skeleton width="40%" />
            </Busy>
          </Match>
        </Switch>
      </div>
    </section>
  );
}
