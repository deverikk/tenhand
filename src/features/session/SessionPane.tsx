import { homeDir } from "@tauri-apps/api/path";
import {
  createEffect,
  createMemo,
  createResource,
  createSignal,
  on,
  onCleanup,
  onMount,
  Show,
  untrack,
  createRoot,
} from "solid-js";
import { unwrap } from "solid-js/store";
import { activePage, events, executeCommand, ownWindow, withShortcut, workspace, type Command } from "../../core";
import { RunControls, RunNotice } from "../runCommands";
import { labelOf as accountLabel, limitText, planName } from "../accounts/accounts";
import { askToMove } from "../accounts/actions";
import { OtherAccount } from "../accounts/OtherAccount";
import { askSignIn } from "../accounts/SignInDialog";
import { claudeAccounts } from "../accounts/store";
import { blockingOf, LimitBanner, LimitWarning, readUsage, usageNow, usageOf } from "../usage";
import { createHeldConnectors, createHeldHooks, type HooksPlace } from "./heldBack";
import { Banner, type Notice } from "./Banner";
import { chatDetail } from "./chatDetail";
import { OutlineMenu } from "./OutlineMenu";
import { stepFrom } from "./outline";
import { Composer, type SendWhen } from "./Composer";
import { WorktreeMenu, type Where } from "./WorktreeMenu";
import { createSync, SyncControls, SyncNote } from "./SyncControls";
import { SessionHeader, type WorktreePlace } from "./SessionHeader";
import { SetupCard } from "./SetupCard";
import { answerSetup, prepareWorktree, stopSetup } from "./prepareWorktree";
import { WorktreesPage } from "./WorktreesPage";
import { RunningPage } from "./RunningPage";
import { branchFromMessage, continuationPrompt, type Branches, type Worktree } from "./worktrees";
import { createTicking } from "../../ui/ticking";
import { followSession } from "./followSession";
import { current, type ContinueFrom, type OnBranch, type SamePlace, type SessionStart } from "./current";
import {
  DEFAULT_EFFORT,
  defaultEffort,
  effortLabel,
  effortLevel,
  effortLevels,
  effortMenuOptions,
  type EffortChoice,
} from "./effort";
import type {
  SaveWorktreeSession,
  OpenedSession,
  RespondPermission,
  SetEffort,
  SetMode,
  SessionPlace,
  SetModel,
  StartSession,
  StopSession,
} from "./feature";
import { ContextMeter, type ContextView } from "./ContextMeter";
import { modelNote, NEARLY_FULL, connectorName, shortenedIn, tokensText, toolNames } from "./context";
import { SameFilesStrip } from "./SameFilesStrip";
import { ConnectorStrip, PlugIcon } from "./ConnectorStrip";
import { createConnectorTrouble } from "./connectorTrouble";
import { createSessionContext } from "./sessionContext";
import { detailsSource, type DetailsSource } from "./detailsSource";
import { DetailsCard, DetailsIcon } from "./SessionDetails";
import { DropOverlay } from "./DropOverlay";
import { loadBackTo, loadEarlier, newestPart } from "./earlier";
import { createDrop } from "./fileDrop";
import { AttachmentViewer } from "./AttachmentViewer";
import { PictureIcon } from "./AttachmentTiles";
import { labelOf, quotedPath } from "./attachments";
import { createTray, relocate } from "./attachmentTray";
import { BoltIcon, fastBlocked, type Extras } from "./ExtraOptions";
import { firstFolderNote, folderProblem, usedElsewhere, type FolderProblem } from "./extraFolders";
import { FolderMenu } from "./FolderMenu";
import { hasFolder, without } from "./folders";
import { FoldersMenu } from "./FoldersMenu";
import { ChatMenu } from "./ChatMenu";
import { suggesting } from "./suggestion";
import { sessionSettings } from "./sessionSettings";
import { reached } from "./spending";
import { SpendingStrips } from "./SpendingStrips";
import { sessionTitle, type SessionSummary } from "./history";
import { baseName, projectFolder } from "./paths";
import { createFolderState, currentProject } from "./folderState";
import { MessageList, READING_LINE } from "./MessageList";
import { composerDraft, composerFocus, composerLines, composerParts } from "./composerDraft";
import { keepDraft } from "./drafts";
import { FindBar, type ChatReach } from "./FindBar";
import { createRecall, sentMessages } from "./recall";
import { GoOnRow, MessageEditor, MessageTools } from "./Resend";
import { goOnAfter, replaceFrom } from "./replace";
import {
  conversationCut,
  placeCheckpoints,
  rewindLabel,
  type Checkpoints,
  type GoingBack,
  type RewindChoice,
} from "./checkpoints";
import { CheckpointMark, CheckpointsPanel, RewindPopover, type RewindTarget } from "./Rewind";
import type { Turn } from "./messages";
import { keepDefaultEfforts, loadSavedModels, matchModel, modelLabel, modelMenuOptions, saveModels } from "./models";
import { isSessionMode, MODE_OPTIONS, modeLabel } from "./modes";
import { fadeOutCopy, slideFrom } from "./motion";
import { PermissionPrompt, type PromptControls } from "./PermissionPrompt";
import { PLAN_TOOL, sentBackPlan } from "./plan";
import { QuestionPrompt } from "./QuestionPrompt";
import { answeredInput, answerMessage, isQuestion, questionsOf, type Answer, type Question } from "./questions";
import { followOptions, followProject } from "./projectChoices";
import { projectFor, type Project } from "./projects";
import { ProjectTile } from "./ProjectSwitcher";
import { offerCommands } from "./sideCommands";
import { SplitView } from "./SplitView";
import { ProjectHome } from "./ProjectHome";
import { projectSettings, startFolderOf } from "./projectSettings";
import { MakeStyle } from "./MakeStyle";
import { outputStyles, resolveStyle, styleLabel, styleSettings } from "./outputStyles";
import { StartsIn } from "./StartsIn";
import { styleChoice } from "./styleChoice";
import { ProjectSettingsPage } from "./ProjectSettingsPage";
import { ReadOnlyNote, WorktreeGoneNote } from "./ReadOnlyNote";
import { PermissionMenu, SessionOptions, type AccountChoice } from "./SessionOptions";
import { rememberStart, resumeSession, sendTurn } from "./resume";
import { queues } from "./messageQueue";
import { ProgressLine } from "./ProgressLine";
import { SubagentsChip } from "./SubagentOverview";
import { askedBy } from "./subagents";
import { QueueList } from "./QueueList";
import { isPaused, runs } from "./runs";
import { restoreTurns } from "./transcript";
import { HandedOffStrip } from "./HandedOver";
import { setHandingOff } from "./handoff";
import { SinceLeft } from "./SinceLeftCard";
import { leftPlaces, newFrom, recapOf, sinceLeftSettings, wasAway, type LeftAt, type NewFrom } from "./sinceLeft";
import { WaitStrips } from "./WaitStrips";
import { isLinked, shownPrompt } from "./linkedText";
import { userWrote } from "./linkedStore";
import { SleepStrip } from "./SleepStrip";
import { WaitingSessions } from "./WaitingSessions";
import type {
  ModelOption,
  PermissionMode,
  PermissionReply,
  PermissionRequest,
  SessionMode,
  SessionOptions as SessionOptionValues,
  Attachment,
} from "./protocol";
import { createFollowScroll } from "./scroll";
import { touchedPaths } from "./touched";
import { EmptyState, FolderOpenIcon } from "../../ui/EmptyState";
import { Busy, createLoadPhase, LoadNote, Skeleton, type LoadPhase } from "../../ui/Loading";
import { Spinner } from "../../ui/Spinner";
import { Strip } from "../../ui/Strip";
import {
  AllowIcon,
  DenyIcon,
  EffortIcon,
  FolderIcon,
  ModelIcon,
  SearchIcon,
  ShieldIcon,
  StopIcon,
} from "../../ui/commandIcons";
import "./SessionPane.css";

export function CurrentSession() {
  return (
    <Show
      when={current.home()}
      keyed
      fallback={
        <Show
          when={current.worktrees()}
          keyed
          fallback={
            <Show
              when={current.running()}
              keyed
              fallback={
                <Show when={current.settings()} keyed fallback={<SessionView />}>
                  {(path) => <ProjectSettingsPage path={path} />}
                </Show>
              }
            >
              {(path) => <RunningPage path={path} />}
            </Show>
          }
        >
          {(path) => <WorktreesPage path={path} />}
        </Show>
      }
    >
      {(path) => <ProjectHome path={path} />}
    </Show>
  );
}

function SessionView() {
  return (
    <SplitView>
      {(session, active, mixed) => (
        <SessionPane
          sessionId={session.id}
          active={active()}
          mixed={mixed()}
          saved={session.saved}
          start={session.start}
          continueFrom={session.continueFrom}
          onBranch={session.onBranch}
          samePlace={session.samePlace}
        />
      )}
    </SplitView>
  );
}

/** Sessions where the user has already waved away that they are nearly full. */
const [fullNoted, setFullNoted] = createSignal<ReadonlySet<string>>(new Set());

const FullIcon = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <circle cx="8" cy="8" r="5.5" />
    <path d="M8 5v3.5M8 11v.01" />
  </svg>
);

const HookIcon = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d="M10.5 2.5v6.7a3.3 3.3 0 1 1-6.6 0V7.5l2 2M9 2.5h3" />
  </svg>
);

const HeaderTile = (props: { project: Project }) => (
  <span class="header-tile" data-tip={props.project.name}>
    <ProjectTile project={props.project} />
  </span>
);

const titleOf = (turn: Turn | undefined) => turn && labelOf(shownPrompt(turn.prompt), turn.attachments).split("\n")[0];

/** The sessions that have been told their style is gone. */
const goneToldFor = new Set<string>();

function SessionPane(props: {
  sessionId: string;
  /** Whether it is the one on screen, or of two the one being typed in. */
  active: boolean;
  /** Whether the session beside it is from another project. */
  mixed: boolean;
  saved: boolean;
  start?: SessionStart;
  continueFrom?: ContinueFrom;
  onBranch?: OnBranch;
  samePlace?: SamePlace;
}) {
  const { sessionId, saved } = props;
  let dock: HTMLDivElement | undefined;
  let intro: HTMLHeadingElement | undefined;
  let input: HTMLTextAreaElement | undefined;
  let composer: HTMLFormElement | undefined;
  let pane: HTMLElement | undefined;

  const scroll = createFollowScroll();
  const folders = createFolderState();
  const [draft, setDraft] = createSignal("");
  createEffect(() => {
    const text = composerDraft.text();
    if (text === null || current.id() !== sessionId) return;
    composerDraft.clear();
    setDraft((unsent) => (unsent.trim() ? `${unsent.trimEnd()}${composerDraft.between()}${text}` : text));
    queueMicrotask(() => input?.focus());
  });
  createEffect(on(composerFocus.asked, () => current.id() === sessionId && input?.focus(), { defer: true }));
  const [home, setHome] = createSignal("");
  const [savedCwd, setSavedCwd] = createSignal("");
  const [sidecarNotice, setSidecarNotice] = createSignal<Notice | null>(null);
  const [mode, setMode] = createSignal<PermissionMode>("default");
  const [modeKnown, setModeKnown] = createSignal(false);
  const [models, setModels] = createSignal<ModelOption[]>(loadSavedModels());
  const [model, setModel] = createSignal<string | null>(null);
  const [effort, setEffort] = createSignal<EffortChoice>(DEFAULT_EFFORT);
  const [opened, setOpened] = createSignal<OpenedSession | null>(null);
  const live = !!runs.get(sessionId)?.turns.length;
  const left = leftPlaces.get(sessionId);
  const [loading, setLoading] = createSignal(saved && !live);
  const [readOnly, setReadOnly] = createSignal(false);
  const loadPhase = createLoadPhase(loading);
  const run = () => runs.get(sessionId);
  const turns = () => run()?.turns ?? [];
  const earlier = () => run()?.earlier ?? null;
  const loadedTurns = createMemo(() => turns().slice(earlier()?.turns ?? 0));
  const hasHistory = () => run()?.hasHistory ?? false;
  const workingIn = () => run()?.workingIn || savedCwd();
  const stopping = () => run()?.stopping ?? false;
  const permissions = (): PermissionRequest[] => run()?.permissions ?? [];
  const answering = () => run()?.answering ?? false;
  const [prompt, setPrompt] = createSignal<PromptControls | null>(null);
  const canAnswer = () => {
    const shown = prompt();
    return !!shown && !answering() && !shown.editing();
  };
  const settings = () => sessionSettings.of(sessionId);
  const spent = () => run()?.spent ?? 0;
  let openOptions = (_row: "limit" | "style") => {};
  const [folderNote, setFolderNote] = createSignal<(FolderProblem & { again?: boolean }) | null>(null);
  const [reopened, setReopened] = createSignal<{ id: string; questions: Question[] } | null>(null);
  const canAnswerLate = () => !running() && !readOnly() && !opened()?.worktreeGone;
  const usage = () => run()?.usage ?? null;
  const notice = () => sidecarNotice() ?? run()?.notice ?? null;
  const levels = () => effortLevels(models(), model() ?? "default");
  const running = () => runs.running(sessionId);
  const locked = () => saved || hasHistory() || running();
  // The project follows the side in use, so a new session on the other side keeps its own.
  const [ownFolder, setOwnFolder] = createSignal(untrack(folders.folder));
  createEffect(() => {
    const now = folders.folder();
    if (untrack(() => props.active)) setOwnFolder(now);
  });
  const folder = () =>
    run()?.folder ?? (saved ? (opened()?.folder ?? "") : props.active ? folders.folder() : ownFolder());
  const showProject = followSession({
    active: () => props.active,
    folder() {
      if (!saved && !run()?.folder) return ownFolder();
      return folder() || opened() ? (projectFolder(folder()) ?? "") : null;
    },
  });
  const startIn = (path: string) => {
    setOwnFolder(path);
    showProject(path);
    folders.remember(path);
  };
  const sessionPath = () => workingIn() || folder();
  /** Where Claude starts, when that isn't where it works. */
  const startsIn = (): string | null => {
    const state = run();
    if (state?.elsewhere) return state.elsewhere.start;
    if (saved) return opened()?.startFolder ?? null;
    return state?.workingIn ? null : startFolderOf(folder());
  };
  const held = createHeldConnectors(() => startsIn() ?? folder());
  const checkFolders = (paths: string[]) => executeCommand<boolean[]>("session.foldersExist", { paths });
  const [startThere, { refetch: checkStart }] = createResource(
    () => {
      const path = startsIn();
      return path ? { path, page: activePage.get() } : null;
    },
    ({ path }) =>
      checkFolders([path])
        .then(([there]) => there)
        .catch(() => true),
  );
  const startGone = () => !!startsIn() && startThere.latest === false;
  const settingUp = () => {
    const status = run()?.setup?.status;
    return status === "running" || status === "failed";
  };

  const [branches] = createResource(
    () => !locked() && folder(),
    (repo) => executeCommand<Branches>("project.listBranches", { repo }).catch(() => null),
  );
  const [where, setWhere] = createSignal<Where>("worktree");
  const project = followProject(folder, () => !locked(), {
    model: setModel,
    effort: (level) => setEffort(level ?? DEFAULT_EFFORT),
    permissionMode(next) {
      setMode(next ?? "default");
      setModeKnown(next !== null);
    },
    place: (next) => setWhere(next ?? "worktree"),
    outputStyle(next) {
      const outputStyle = next ?? styleSettings.value().style;
      untrack(() => {
        sessionSettings.prepare(sessionId);
        sessionSettings.load(sessionId, { ...settings(), outputStyle });
      });
    },
  });
  const canFollow = () => !locked() && !!folder();
  const chooseWhere = (next: Where) => {
    project.chose("place");
    setWhere(next);
  };
  const [typedBranch, setTypedBranch] = createSignal<string | null>(null);
  const [chosenBase, setChosenBase] = createSignal<string | null>(null);
  const branchName = () => typedBranch() ?? branchFromMessage(draft());
  const startFrom = () => chosenBase() ?? branches()?.current ?? branches()?.all[0] ?? "HEAD";
  const inWorktree = () => !locked() && !props.samePlace && !!branches() && where() === "worktree";
  const [madeWorktree, setMadeWorktree] = createSignal<WorktreePlace | null>(null);
  const place = (): SessionPlace => ({
    sessionId,
    cwd: sessionPath() || null,
    branch: worktree()?.branch ?? null,
    port: worktree()?.port ?? null,
  });
  const worktree = (): WorktreePlace | null => {
    const saved = opened();
    if (madeWorktree() || !saved?.worktree) return madeWorktree();
    return { path: saved.worktree, base: saved.worktreeBase, branch: saved.worktreeBranch, port: saved.port };
  };

  const hooksWork = () => (opened()?.worktreeGone ? "" : (worktree()?.path ?? folder()));
  const hooksStart = () => (opened()?.worktreeGone ? "" : (startsIn() ?? hooksWork()));
  const heldAtStart = createHeldHooks(hooksStart);
  const heldAtWork = createHeldHooks(() => (startsIn() ? hooksWork() : ""), true);
  const heldHooks = () => (heldAtStart.names().length ? heldAtStart : heldAtWork);
  const hooksPlace = (): HooksPlace =>
    heldHooks() === heldAtStart ? { folder: hooksStart() } : { folder: hooksWork(), onlyWorksThere: true };

  const windowOf = (value: string) => models().find((option) => option.value === value)?.contextWindow;
  const context = createSessionContext({
    sessionId,
    saved,
    cwd: () => {
      if (saved && (!opened() || readOnly() || opened()?.worktreeGone)) return null;
      return sessionPath();
    },
    model,
    window: () => windowOf(model() ?? "default"),
    outdated: () => !!opened()?.imported,
  });
  const trouble = createConnectorTrouble(context);
  const details: DetailsSource = {
    trouble,
    sessionId,
    title: () => titleOf(turns()[0]) || "New session",
    turns,
    running,
    worktree: () => worktree(),
    worktreeGone: () => opened()?.worktreeGone ?? false,
    folder: () => folder(),
    cwd: () => sessionPath(),
    context,
    onError: (message) => sessionFailed(message),
    onContinue: (from) => current.continueIn({ ...from, project: folder() }),
  };
  createEffect(() => {
    if (props.active) onCleanup(detailsSource.show(details));
  });
  const [detailsOpen, setDetailsOpen] = createSignal(false);
  let detailsButton: HTMLButtonElement | undefined;
  let detailsFrom: HTMLElement | null = null;
  const inSession = () => saved || turns().length > 0;
  const toggleDetails = () => {
    if (workspace.isOpen("details")) return workspace.close("details");
    if (detailsOpen()) return closeDetails(true);
    detailsFrom = document.activeElement as HTMLElement | null;
    setDetailsOpen(true);
  };
  const closeDetails = (refocus: boolean) => {
    setDetailsOpen(false);
    if (refocus) (detailsFrom?.isConnected && detailsFrom !== document.body ? detailsFrom : detailsButton)?.focus();
  };

  const [contextView, setContextView] = createSignal<ContextView | null>(null);
  const [turnedOff, setTurnedOff] = createSignal<{ name: string; tokens: number } | null>(null);
  const shortened = () => shortenedIn(turns());
  const tools = createMemo(() => toolNames(turns()));
  const nearlyFull = () =>
    !running() && !fullNoted().has(sessionId) && context.started() && (context.percent() ?? 0) >= NEARLY_FULL;
  let revealTurn: (turnId: string) => void = () => {};
  let chatReach: ChatReach | undefined;
  let openOutline = () => {};
  const [at, setAt] = createSignal(0);
  const [stepped, setStepped] = createSignal(false);
  const [goingBack, setGoingBack] = createSignal(false);
  /** Loads the chat back to a turn, or says why that didn't work. */
  const reachBack = async (turn: number) => {
    if (turn < 0 || turn >= (earlier()?.turns ?? 0)) return true;
    setGoingBack(true);
    try {
      await loadBackTo(sessionId, turn);
      return true;
    } catch (error) {
      sessionFailed(`Couldn't load earlier messages: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    } finally {
      setGoingBack(false);
    }
  };
  const goTo = async (turnId: string) => {
    scroll.letGo();
    if (!(await reachBack(turns().findIndex(({ id }) => id === turnId)))) return;
    chatReach?.show(turnId);
    setAt(turns().findIndex(({ id }) => id === turnId));
    setStepped(true);
    // A row far away is only drawn once the chat has scrolled there.
    const focus = (tries: number) => {
      const message = chatReach?.row(turnId)?.querySelector<HTMLElement>(".user-message");
      if (!message) return void (tries && setTimeout(() => focus(tries - 1), 50));
      message.tabIndex = -1;
      message.focus({ preventScroll: true });
    };
    setTimeout(() => focus(10), 50);
  };
  const [since, setSince] = createSignal<{ left: LeftAt; from: NewFrom; until: string; card: boolean } | null>(null);
  const noteLeft = () => leftPlaces.note(sessionId, turns(), run()?.spent ?? 0);
  async function showSince(left: LeftAt | undefined) {
    const away = sinceLeftSettings.value().on && wasAway(left, Date.now());
    noteLeft();
    if (away && left.turns <= (earlier()?.turns ?? 0)) {
      if (!(await reachBack(left.turns - 1)) || !scroll.pinned()) return;
    }
    const from = away && newFrom(turns(), left);
    if (!left || !from) return;
    const asks = runs.needsYou(sessionId);
    setSince({ left, from, until: turns().at(-1)!.id, card: asks });
    if (asks) return;
    scroll.letGo();
    const land = (tries: number, settled: number) => {
      const chat = scroll.scroller();
      const line = chat?.querySelector<HTMLElement>(".since-left");
      if (!chat || !tries) return;
      if (line) line.scrollIntoView({ block: "start" });
      else chatReach?.show(from.turnId);
      if (!line || settled < 3) return void setTimeout(() => land(tries - 1, line ? settled + 1 : 0), 50);
      const rest =
        chat.scrollHeight - chat.scrollTop - (line.getBoundingClientRect().top - chat.getBoundingClientRect().top);
      if (rest <= chat.clientHeight - READING_LINE) scroll.jumpToEnd();
      else {
        setSince((shown) => shown && { ...shown, card: true });
        // The card can make room for the line to reach the top.
        scroll.letGo();
        setTimeout(() => chat.querySelector(".since-left")?.scrollIntoView({ block: "start" }));
      }
    };
    setTimeout(() => land(20, 0));
  }
  const sinceView = () => {
    const shown = since();
    const recap = () => {
      const now = since();
      const state = run();
      if (!now?.card || !state || state.turns.at(-1)?.id !== now.until) return null;
      return recapOf(state, now.from, now.left, clock());
    };
    return (
      shown && (
        <SinceLeft
          at={shown.left.at}
          recap={recap()}
          onReview={() => void executeCommand("session.review", { sessionId }).catch((e) => sessionFailed(String(e)))}
          onEnd={scroll.jumpToEnd}
        />
      )
    );
  };
  const clock = createTicking(60_000);
  const onFocus = () => {
    // Using the page in the preview takes the focus too, with the chat still in sight beside it.
    if (!workspace.isOpen("preview")) void showSince(leftPlaces.get(sessionId));
  };
  addEventListener("blur", noteLeft);
  addEventListener("focus", onFocus);
  const onQuit = () => document.hasFocus() && noteLeft();
  addEventListener("pagehide", onQuit);
  onCleanup(() => {
    onQuit();
    removeEventListener("blur", noteLeft);
    removeEventListener("focus", onFocus);
    removeEventListener("pagehide", onQuit);
  });
  createEffect(() => scroll.pinned() && setStepped(false));
  const step = (by: 1 | -1) => {
    const reading = chatReach?.reading();
    if (!reading) return;
    const from = turns().findIndex(({ id }) => id === reading.turnId);
    const next = stepFrom(from, reading.inside, by, turns().length);
    void goTo(turns()[next].id);
  };
  let focusFind = () => {};
  const [finding, setFinding] = createSignal<string | null>(null);
  const find = () => {
    if (finding() !== null) return focusFind();
    const selected = getSelection();
    const inChat = selected?.anchorNode && scroll.scroller()?.contains(selected.anchorNode);
    const text = inChat ? selected.toString().trim() : "";
    setFinding(text.includes("\n") ? "" : text);
  };

  const turnConnector = async (name: string, on: boolean, tokens = 0) => {
    try {
      await context.turn(name, on);
      setTurnedOff(on ? null : { name, tokens });
    } catch (error) {
      sessionFailed(String(error));
    }
  };

  const shorten = async (keep: string) => {
    setContextView(null);
    setTooLong(null);
    if (running()) return;
    runs.begin(sessionId, "", folder());
    scroll.jumpToEnd();
    input?.focus();
    try {
      await executeCommand("session.start", {
        ...startSettings(),
        prompt: `/compact ${keep}`.trim(),
      } satisfies StartSession);
    } catch (error) {
      runs.fail(sessionId, String(error));
    }
  };

  createEffect(
    on(
      () => run()?.mode,
      (reported) => reported && followMode(reported),
    ),
  );
  createEffect(
    on(
      () => run()?.model,
      (reported) => reported && setModel((chosen) => matchModel(models(), chosen, reported)),
    ),
  );

  const setNotice = (next: Notice | null) => {
    if (next?.source === "sidecar") return setSidecarNotice(next);
    if (!next && sidecarNotice()) return setSidecarNotice(null);
    runs.setNotice(sessionId, next);
  };

  const reconnecting = (): Notice => ({
    source: "sidecar",
    tone: "info",
    busy: true,
    message: "Lost the connection to Claude Code. Reconnecting…",
  });

  const disconnected = (error?: string | null): Notice => ({
    source: "sidecar",
    tone: "error",
    message: error ? `Couldn't reconnect to Claude Code: ${error}` : "Couldn't reconnect to Claude Code.",
    action: { label: "Retry", run: retry },
  });

  const sessionFailed = (message: string) => runs.setNotice(sessionId, { source: "session", tone: "error", message });

  async function retry() {
    setNotice(reconnecting());
    try {
      await executeCommand("sidecar.restart");
    } catch (error) {
      setNotice(disconnected(String(error)));
    }
  }

  const listModels = () => void executeCommand("session.listModels").catch(() => {});

  async function openSaved() {
    try {
      const session = await executeCommand<OpenedSession>("session.open", { sessionId });
      setOpened(session);
      showProject(projectFolder(session.folder) ?? "");
      setReadOnly(session.imported);
      setSavedCwd(session.cwd);
      setModel(session.model);
      setEffort(session.effort ?? DEFAULT_EFFORT);
      runs.setSpent(
        sessionId,
        session.costUsd,
        session.outcome === "stopped" && reached(session.options.limit, session.costUsd),
      );
      if (live) return;
      await executeCommand("session.loadHistory", newestPart(sessionId, session));
    } catch (error) {
      setLoading(false);
      sessionFailed(String(error));
    }
  }

  function showHistory(saved: Parameters<typeof restoreTurns>[2]) {
    const history = saved.messages;
    const restored = restoreTurns(sessionId, opened(), saved);
    setLoading(false);
    scroll.jumpToEnd();
    void showSince(left);
    if (!restored.length) {
      runs.setNotice(sessionId, {
        source: "session",
        tone: "info",
        message: history.length
          ? "This session has no messages to show."
          : "Couldn't find this session's messages, so your next prompt starts it over.",
      });
    }
  }

  onMount(async () => {
    homeDir().then(setHome, () => {});
    listModels();
    if (saved) void openSaved();
    else sessionSettings.prepare(sessionId);
    if (live) {
      scroll.jumpToEnd();
      void showSince(left);
    }
    if (props.continueFrom) {
      startIn(props.continueFrom.project);
      chooseWhere("worktree");
      setChosenBase(props.continueFrom.branch);
      input?.focus();
    }
    if (props.samePlace) {
      if (props.samePlace.folder) startIn(props.samePlace.folder);
      setMadeWorktree(props.samePlace.worktree);
      input?.focus();
    }
    if (props.start) begin(props.start);
    if (props.onBranch) {
      startIn(props.onBranch.project);
      chooseWhere("worktree");
      setDraft(props.onBranch.draft);
      input?.focus();
    }
    try {
      if ((await executeCommand("sidecar.status")) === "stopped") setNotice(disconnected());
    } catch {
      setNotice(disconnected());
    }
  });

  const sub = events.on("sidecar.event", ({ payload: event }) => {
    if (event.type === "sidecar.ready") {
      if (notice()?.source === "sidecar") setNotice(null);
      listModels();
    } else if (event.type === "models.listed") {
      if (event.payload.account !== claudeAccounts.inUse()) return;
      const next = keepDefaultEfforts(models(), event.payload.models);
      setModels(next);
      saveModels(next);
    } else if (event.type === "sidecar.exited") {
      setNotice(event.payload.restarting ? reconnecting() : disconnected(event.payload.error));
    } else if (event.type === "error") {
      const { command, message } = event.payload;
      if (typeof command !== "object" || !("sessionId" in command) || command.sessionId !== sessionId) return;
      if (command.type === "session.setMode") {
        return sessionFailed(`Couldn't switch to ${modeLabel(command.mode)}: ${message}`);
      }
      if (command.type === "session.setEffort") {
        return sessionFailed(`Couldn't switch to ${effortLabel(command.effort ?? DEFAULT_EFFORT)}: ${message}`);
      }
      if (command.type === "session.setModel") {
        return sessionFailed(`Couldn't switch to ${modelLabel(models(), command.model)}: ${message}`);
      }
      if (command.type === "session.history" && command.before === undefined) {
        setLoading(false);
        return sessionFailed(`Couldn't load this session's messages: ${message}`);
      }
    } else if (event.type === "session.history" && event.payload.sessionId === sessionId) {
      if (event.payload.before === undefined) showHistory(event.payload);
    }
  });
  onCleanup(() => sub.dispose());

  const [checkedAt, setCheckedAt] = createSignal(Date.now());
  const [checkpoints, { refetch: refetchCheckpoints }] = createResource(
    () => (saved || turns().length) && sessionPath(),
    (path) =>
      executeCommand<Checkpoints>("session.checkpoints", { sessionId, path })
        .catch(() => null)
        .finally(() => setCheckedAt(Date.now())),
  );
  const [showCheckpoints, setShowCheckpoints] = createSignal(false);
  createEffect(on(showCheckpoints, (open) => open && void refetchCheckpoints(), { defer: true }));
  const [rewinding, setRewinding] = createSignal<RewindTarget | null>(null);
  const canRewind = () => !running() && !loading() && !readOnly() && !!sessionPath();

  async function rewind(target: RewindTarget, choice: RewindChoice) {
    const path = sessionPath();
    const cut = choice === "code" ? null : conversationCut(turns(), placed(), target.checkpoint.id);
    if (cut && "reason" in cut) throw new Error(cut.reason);
    if (cut) await loadBackTo(sessionId, cut.keep - 1);
    try {
      if (choice !== "conversation") {
        await executeCommand("session.rewindCode", {
          sessionId,
          path,
          checkpoint: target.checkpoint.id,
          label: rewindLabel(target.number),
        });
      }
      if (cut) {
        await executeCommand("session.rewindConversation", { sessionId, resumeAt: cut.resumeAt });
        const { prompt: dropped = "", attachments = [] } = turns()[cut.keep] ?? {};
        runs.truncate(sessionId, cut.keep);
        if (!draft().trim() && !tray.items().length) {
          setDraft(dropped);
          tray.restore(attachments);
        }
        input?.focus();
      }
    } finally {
      void refetchCheckpoints();
    }
  }
  const placed = createMemo(() =>
    placeCheckpoints(
      turns().map(({ id, prompt, attachments }) => ({ id, prompt: labelOf(prompt, attachments) })),
      checkpoints.latest?.checkpoints ?? [],
    ),
  );
  const checkpointSub = events.on("sidecar.event", ({ payload: event }) => {
    if ((event.type === "session.started" || event.type === "session.ended") && event.payload.sessionId === sessionId) {
      void refetchCheckpoints();
    }
  });
  onCleanup(() => checkpointSub.dispose());

  function followMode(reported: PermissionMode) {
    setMode(reported);
    setModeKnown(true);
  }

  const selectMode = async (next: SessionMode) => {
    project.chose("permissionMode");
    followMode(next);
    if (!running()) return;
    try {
      await executeCommand("session.setMode", { sessionId, mode: next } satisfies SetMode);
    } catch (error) {
      sessionFailed(`Couldn't switch to ${modeLabel(next)}: ${String(error)}`);
    }
  };

  const [fastNoted, setFastNoted] = createSignal(false);
  const fastPaused = () => settings().fastMode && run()?.fast?.state === "cooldown" && !fastNoted();

  const [tooLong, setTooLong] = createSignal<string | null>(null);

  const selectModel = async (next: string) => {
    const window = windowOf(next);
    const used = context.started() ? (context.reading()?.used ?? 0) : 0;
    if (window && used > window) return void setTooLong(next);
    setTooLong(null);
    project.chose("model");
    setModel(next);
    if (!running()) return;
    try {
      await executeCommand("session.setModel", { sessionId, model: next } satisfies SetModel);
    } catch (error) {
      sessionFailed(`Couldn't switch to ${modelLabel(models(), next)}: ${String(error)}`);
    }
  };

  const selectEffort = async (next: EffortChoice) => {
    project.chose("effort");
    setEffort(next);
    if (!running()) return;
    try {
      await executeCommand("session.setEffort", {
        sessionId,
        effort: effortLevel(next),
      } satisfies SetEffort);
    } catch (error) {
      sessionFailed(`Couldn't switch to ${effortLabel(next)}: ${String(error)}`);
    }
  };

  /** Goes on where the limit stopped it, or with the messages that waited for a higher one. */
  const goOnAfterLimit = () => {
    if (running() || sessionSettings.atLimit(sessionId)) return;
    rememberStart(startSettings());
    if (run()?.limited) void resumeSession(sessionId);
    else queues.settle(sessionId);
  };

  const changeSettings = async (changes: Partial<SessionOptionValues>) => {
    const held = sessionSettings.atLimit(sessionId);
    try {
      await sessionSettings.change(sessionId, changes, inSession());
      if (held) goOnAfterLimit();
    } catch (error) {
      sessionFailed(String(error));
    }
  };

  const addFolders = (paths: string[]) => {
    const given = settings().folders;
    const first = !given.length;
    void changeSettings({ folders: [...given, ...paths.filter((path) => !hasFolder(given, path))] });
    setFolderNote(
      first ? { title: "Claude can use another folder", body: firstFolderNote(!!worktree() || inWorktree()) } : null,
    );
  };

  const addFolder = async () => {
    setFolderNote(null);
    const path = await executeCommand<string | null>("session.chooseFolder", {
      title: "Choose another folder Claude can use",
    });
    input?.focus();
    if (!path) return;
    const problem = folderProblem(path, sessionPath(), settings().folders, home());
    if (problem) return setFolderNote({ ...problem, again: true });
    addFolders([path]);
  };

  const busyElsewhere = (path: string) =>
    usedElsewhere(
      path,
      sessionId,
      runs.ids().map((id) => ({
        id,
        running: runs.running(id),
        places: [runs.get(id)?.workingIn || null, runs.get(id)?.folder ?? null],
      })),
    );

  const extras = (): Extras => {
    const chosen = model() ?? "default";
    const option = models().find(({ value }) => value === chosen);
    const usage = usageOf(account());
    return {
      options: settings(),
      spent: spent(),
      plan: usage ? usage.plan : undefined,
      fastBlocked: fastBlocked(
        option ? { name: modelLabel(models(), chosen), fast: option.supportsFastMode } : null,
        run()?.fast?.reason,
      ),
      usualCost: () => executeCommand("session.usualCost", { folder: folder() || null, sessionId }),
      onChange: (changes) => void changeSettings(changes),
    };
  };

  const goneStyle = () => resolveStyle(settings().outputStyle, outputStyles.of(startsIn() ?? sessionPath())).gone;
  const [styledAt, setStyledAt] = createSignal<number | null>(null);
  const [makingStyle, setMakingStyle] = createSignal(false);
  const [goneSeen, setGoneSeen] = createSignal(goneToldFor.has(sessionId));
  const dismissGone = () => {
    goneToldFor.add(sessionId);
    setGoneSeen(true);
  };
  const pickStyle = (name: string) => {
    project.chose("outputStyle");
    setStyledAt(running() ? turns().length : null);
    void changeSettings({ outputStyle: name });
  };
  const ownStyle = () =>
    styleChoice({
      chosen: settings().outputStyle,
      folder: startsIn() ?? sessionPath(),
      project,
      canFollow: canFollow(),
      later: running() && styledAt() === turns().length,
      onPick: pickStyle,
      onMake: () => setMakingStyle(true),
      onProblem: sessionFailed,
    });

  const revealFolder = () => void executeCommand("session.revealFolder", { path: sessionPath() });
  const copyFolder = () => navigator.clipboard.writeText(sessionPath());

  const selectFolder = (path: string) => {
    if (locked()) return;
    folders.select(path);
    input?.focus();
  };

  const chooseFolder = async () => {
    const picked = await executeCommand<string | null>("session.chooseFolder", {
      defaultPath: folders.folder() || undefined,
    });
    if (picked) selectFolder(picked);
    else input?.focus();
  };

  const noProjectYet = () =>
    !saved && !props.start && !folders.folder() && !folders.pinned().length && !folders.recent().length;
  const [hasSessions] = createResource(
    () => noProjectYet() || undefined,
    async () => (await executeCommand<SessionSummary[]>("session.list")).length > 0,
  );
  const firstLaunch = () => noProjectYet() && hasSessions() === false && !turns().length;

  const addToDraft = (text: string) => {
    setDraft((draft) => (draft && !/\s$/.test(draft) ? `${draft} ${text}` : draft + text));
    input?.focus();
  };
  const tray = createTray({
    sessionId,
    place: () => ({
      cwd: props.samePlace?.worktree?.path || sessionPath() || folder() || null,
      project: folder() || null,
    }),
    onFolder: (path) => addToDraft(quotedPath(path)),
  });
  const [sending, setSending] = createSignal(false);
  const recall = createRecall({ text: draft, setText: setDraft, sent: () => sentMessages(turns()) });
  keepDraft({
    sessionId,
    text: () => recall.kept() || draft(),
    setText: setDraft,
    tray,
    folder: () => folder() || null,
    unsaved: () => !saved && !hasHistory() && !running(),
    keeps: () => saved || hasHistory() || !(props.onBranch || props.continueFrom || props.samePlace),
    input: () => input,
  });

  const canAttach = () => !readOnly() && !opened()?.worktreeGone && !firstLaunch();
  createEffect(() => {
    const lines = composerLines.waiting().some((other) => other.sessionId === sessionId);
    if (!lines || loading()) return;
    untrack(() => {
      const taken = composerLines.take(sessionId);
      if (!canAttach()) return sessionFailed("This session can't take a message, so the lines weren't added.");
      for (const { terminal, text, from } of taken) tray.addLines(terminal, text, from);
      queueMicrotask(() => input?.focus());
    });
  });
  createEffect(() => {
    if (loading() || !composerParts.waiting().some((other) => other.sessionId === sessionId)) return;
    untrack(() => {
      const taken = composerParts.take(sessionId);
      if (!canAttach()) return sessionFailed("This session can't take a message, so nothing was added.");
      for (const part of taken.flatMap(({ parts }) => parts)) tray.addPart(part);
      queueMicrotask(() => input?.focus());
    });
  });
  const suggestion = () => {
    const free = !running() && !draft() && !tray.items().length && !recall.active();
    const waits = blockingOf(account()) || sessionSettings.atLimit(sessionId) || queues.messages(sessionId).length;
    return suggesting.value().on && free && !waits ? (run()?.suggestion ?? undefined) : undefined;
  };
  const attachFiles = async () => {
    const picked = await executeCommand<string[] | null>("session.chooseFiles", { defaultPath: folder() || undefined });
    if (picked) tray.addPaths(picked);
    input?.focus();
  };

  const dragged = createDrop({
    folderTarget: () => (firstLaunch() ? pane : composer),
    takesFolder: () => !locked(),
    onFolder: selectFolder,
    fileTarget: () => pane,
    takesFiles: canAttach,
    onFiles(paths) {
      tray.addPaths(paths);
      input?.focus();
    },
    areFolders: checkFolders,
  });
  const dropFolder = () => {
    const now = dragged();
    return now?.kind === "folder" ? now.path : "";
  };

  let focusLastWaiting: () => boolean = () => false;
  const canInterrupt = () => running() && !stopping() && !settingUp() && !isPaused(run());

  const sendNow = (messageId: string) => {
    if (!running()) rememberStart(startSettings());
    queues.sendNow(sessionId, messageId).catch((error) => sessionFailed(`Couldn't stop Claude: ${String(error)}`));
  };

  const sendLater = (text: string, attachments: Attachment[], when: SendWhen) => {
    userWrote(sessionId);
    const id = queues.add(sessionId, text, when === "held", attachments);
    if (when === "now") sendNow(id);
  };

  // What the session goes on with, also when it was opened again and never ran in this window.
  const startSettings = (): StartSession => {
    const current = mode();
    return {
      sessionId,
      cwd: folder() || null,
      prompt: "",
      resume: true,
      permissionMode: modeKnown() && isSessionMode(current) ? current : undefined,
      model: model() ?? undefined,
      effort: effortLevel(effort()) ?? undefined,
    };
  };

  const sendUnsent = () => {
    if (!running()) rememberStart(startSettings());
    queues.sendUnsent(sessionId);
    scroll.jumpToEnd();
  };

  const send = async (when: SendWhen = "step") => {
    if (loading() || sending()) return;
    if (startGone()) {
      await checkStart();
      if (startGone()) return;
    }
    if (!locked() && !projectSettings.loaded(folder())) {
      setSending(true);
      await projectSettings.load(folder()).finally(() => setSending(false));
    }
    if (tray.items().length) {
      setSending(true);
      const complete = await tray.settle().finally(() => setSending(false));
      if (!complete) return;
    }
    const prompt = draft().trim();
    if (!prompt && !tray.ready().length) return;
    let attachments = tray.release();
    if (running() || (hasHistory() && sessionSettings.atLimit(sessionId))) {
      setDraft(recall.sent());
      return sendLater(prompt, attachments, when);
    }
    const onBranch = !hasHistory() ? props.onBranch : undefined;
    const newWorktree = inWorktree() && {
      repo: folder(),
      branch: onBranch?.branch ?? (branchName() || "feat/session"),
      startFrom: onBranch?.branch ?? startFrom(),
    };

    const dockTop = dock?.getBoundingClientRect().top;
    fadeOutCopy(intro);
    const resume = hasHistory();
    const from = props.continueFrom;
    const sent =
      from && !resume
        ? continuationPrompt(prompt, from, !!newWorktree && newWorktree.startFrom === from.branch)
        : prompt;
    const shared = resume ? null : props.samePlace?.worktree;
    userWrote(sessionId);
    runs.begin(sessionId, sent, folder(), attachments);
    setDraft(recall.sent());
    setReopened(null);
    slideFrom(dock, dockTop);
    scroll.jumpToEnd();

    const current = mode();
    try {
      if (!resume) await sessionSettings.begin(sessionId);
      const made =
        newWorktree &&
        (await executeCommand<Worktree>(
          onBranch ? "project.checkoutWorktree" : "project.createWorktree",
          onBranch ? { repo: newWorktree.repo, branch: newWorktree.branch } : newWorktree,
        ));
      let port: number | null = null;
      if (made) {
        const place = { path: made.path, base: newWorktree.startFrom, branch: made.branch };
        setMadeWorktree({ ...place, port: null });
        port = await prepareWorktree(sessionId, newWorktree.repo, made, (port) =>
          executeCommand("session.saveWorktree", {
            sessionId,
            folder: folder() || null,
            worktree: made.path,
            worktreeBase: newWorktree.startFrom,
            worktreeBranch: made.branch,
            port,
            prompt: sent,
            attachments,
            model: model() ?? undefined,
            effort: effortLevel(effort()) ?? undefined,
          } satisfies SaveWorktreeSession),
        );
        setMadeWorktree({ ...place, port });
        attachments = await relocate(sessionId, attachments, { cwd: made.path, project: newWorktree.repo });
        runs.setAttachments(sessionId, attachments);
      }
      const worktree = made ? made.path : shared?.path;
      await executeCommand("session.start", {
        sessionId,
        cwd: folder() || null,
        worktree,
        worktreeBase: (newWorktree ? newWorktree.startFrom : shared?.base) ?? undefined,
        worktreeBranch: (made ? made.branch : shared?.branch) ?? undefined,
        port: port ?? shared?.port ?? undefined,
        prompt: sent,
        attachments,
        resume,
        permissionMode: modeKnown() && isSessionMode(current) ? current : undefined,
        model: model() ?? undefined,
        effort: effortLevel(effort()) ?? undefined,
      } satisfies StartSession);
    } catch (error) {
      runs.fail(sessionId, String(error));
    }
  };

  function begin(start: SessionStart) {
    if (start.mode) {
      project.chose("permissionMode");
      followMode(start.mode);
    }
    if (start.model) {
      project.chose("model");
      setModel(start.model);
    }
    if (start.effort) {
      project.chose("effort");
      setEffort(start.effort);
    }
    if (start.outputStyle) pickStyle(start.outputStyle);
    setDraft(start.prompt);
    if (start.attachments) tray.restore(start.attachments);
    void send();
  }

  const answerPermission = async (
    request: PermissionRequest,
    reply: PermissionReply,
    others: PermissionRequest[] = [],
  ) => {
    if (answering()) return;
    runs.setAnswering(sessionId, true);
    try {
      if (reply.folder) addFolders([reply.folder]);
      for (const { requestId } of [request, ...others]) {
        await executeCommand("session.respondPermission", {
          sessionId,
          requestId,
          ...reply,
          folder: requestId === request.requestId ? reply.folder : undefined,
        } satisfies RespondPermission);
      }
    } catch (error) {
      runs.setAnswering(sessionId, false);
      sessionFailed(`Couldn't send your answer to Claude Code: ${String(error)}`);
    }
  };

  const answerLate = (questions: Question[], answers: Answer[]) => {
    setReopened(null);
    setDraft([draft().trim(), answerMessage(questions, answers)].filter(Boolean).join("\n"));
    input?.focus();
  };

  const othersLike = (request: PermissionRequest) =>
    permissions().filter((other) => other !== request && !isQuestion(other) && other.toolName !== PLAN_TOOL);

  const continueHere = () => {
    setReadOnly(false);
    queueMicrotask(() => input?.focus());
  };

  const resume = (changes: { model?: string } = {}) =>
    void resumeSession(sessionId, {
      cwd: folder() || null,
      model: model() ?? undefined,
      effort: effortLevel(effort()) ?? undefined,
      ...changes,
    });

  const [edited, setEdited] = createSignal<{ turnId: string; text: string } | null>(null);
  createEffect(() => running() && setEdited(null));
  const editedTurn = createMemo(() => turns().find(({ id }) => id === edited()?.turnId));
  const editBlocked = () => {
    if (running()) return "Claude is working. Stop it first, or add a new message.";
    if (opened()?.worktreeGone) return "This session's folder is gone, so it can't go back.";
    return canRewind() ? null : "This isn't ready yet.";
  };
  const edit = (turn: Turn) => setEdited({ turnId: turn.id, text: turn.prompt });

  /** Runs a message again from where it stands, in place of what came after it. */
  const sendAgain = async (turn: Turn, prompt: string, putBack: boolean) => {
    const replace = replaceFrom(turns(), turn.id);
    if (replace.kind === "no") throw new Error(replace.reason);
    const mark = placed().get(turn.id);
    const attachments = unwrap(turn.attachments);
    if (putBack && mark) {
      await executeCommand("session.rewindCode", {
        sessionId,
        path: sessionPath(),
        checkpoint: mark.checkpoint.id,
        label: rewindLabel(mark.number),
      });
    }
    if (replace.kind === "newSession") {
      const shown = mode();
      return current.startInSamePlace(
        { folder: folder(), worktree: worktree() },
        {
          prompt,
          attachments,
          mode: modeKnown() && isSessionMode(shown) ? shown : undefined,
          model: model() ?? undefined,
          effort: effort(),
        },
      );
    }
    await loadBackTo(sessionId, turns().length - replace.later - 2);
    await executeCommand("session.rewindConversation", { sessionId, resumeAt: replace.resumeAt });
    runs.truncate(sessionId, turns().length - replace.later - 1);
    setEdited(null);
    setReopened(null);
    rememberStart(startSettings());
    scroll.jumpToEnd();
    userWrote(sessionId);
    await sendTurn(sessionId, prompt, attachments);
  };

  /** Asks first when that would put files back or leave this session. */
  const runAgain = async (turn: Turn) => {
    const mark = placed().get(turn.id);
    try {
      const files = mark
        ? await executeCommand<GoingBack[]>("session.checkpointChanges", {
            path: sessionPath(),
            checkpoint: mark.checkpoint.id,
          })
        : [];
      if (files.length || replaceFrom(turns(), turn.id).kind !== "here") return void edit(turn);
      await sendAgain(turn, turn.prompt, false);
    } catch (error) {
      sessionFailed(`Couldn't start over: ${String(error)}`);
    }
  };

  /** A message that never reached Claude goes back to the message box and out again. */
  const sendUnstarted = (turn: Turn) => {
    const attachments = unwrap(turn.attachments);
    runs.truncate(sessionId, 0);
    runs.setNotice(sessionId, null);
    setDraft(turn.prompt);
    tray.restore(attachments);
    void send();
  };

  const modelOf = (family: string) =>
    models().find((option) => `${option.value} ${option.displayName}`.toLowerCase().includes(family));

  const switchModel = (family: string) => {
    const other = modelOf(family);
    if (!other) return;
    setModel(other.value);
    resume({ model: other.value });
  };

  const handOff = async () => {
    const shown = mode();
    const sessions = await executeCommand<SessionSummary[]>("session.list").catch(() => []);
    const named = sessions.find(({ id }) => id === sessionId);
    setHandingOff({
      sessionId,
      title: named ? sessionTitle(named) : details.title().slice(0, 80),
      cwd: workingIn(),
      place: { folder: folder(), worktree: worktree() },
      mode: modeKnown() && isSessionMode(shown) ? shown : undefined,
      model: model(),
      effort: effort(),
    });
  };
  const canHandOff = () => !readOnly() && !opened()?.worktreeGone && hasHistory();

  const usageWait = () => {
    const wait = run()?.wait;
    return wait?.kind === "limit" ? wait : null;
  };

  const account = () => claudeAccounts.ofSession(sessionId);
  createEffect(() => account() !== claudeAccounts.inUse() && readUsage(account()));
  const useAccount = (id: string) => claudeAccounts.use(id).catch((error) => sessionFailed(String(error)));
  const signIn = async () => {
    if (await askSignIn(claudeAccounts.find(account())).catch(() => null)) resume();
  };
  const goOnWith = async (id: string) => {
    if (!(await askToMove(account(), id))) return;
    const waited = !!usageWait();
    if (running()) await stop();
    await new Promise<void>((done) =>
      createRoot((dispose) =>
        createEffect(() => {
          if (running()) return;
          dispose();
          done();
        }),
      ),
    );
    try {
      await claudeAccounts.moveSession(sessionId, id);
      if (waited) resume();
    } catch (error) {
      sessionFailed(String(error));
    }
  };
  const accountChoice = (): AccountChoice | undefined => {
    if (!claudeAccounts.several() || !hasHistory()) return;
    const usable = claudeAccounts.all().filter(({ id, signedIn }) => signedIn || id === account());
    return {
      current: account(),
      all: usable.map((one) => ({
        id: one.id,
        label: accountLabel(one),
        detail: [planName(one), limitText(usageOf(one.id), usageNow())].filter(Boolean).join(" · "),
      })),
      busy: running(),
      onPick: (id) => void goOnWith(id),
    };
  };

  const stop = async () => {
    if (!running() || stopping() || settingUp()) return;
    if (isPaused(run())) return runs.stopWaiting(sessionId);
    runs.setStopping(sessionId, true);
    try {
      await executeCommand("session.stop", { sessionId } satisfies StopSession);
    } catch {
      runs.setStopping(sessionId, false);
    }
  };

  const sync = createSync({
    sessionId,
    path: () => (inSession() && !opened()?.worktreeGone ? (worktree()?.path ?? folder()) : ""),
    onAsk: (prompt) => {
      const alone = !draft().trim() && !tray.items().length;
      setDraft(alone ? prompt : `${draft().trimEnd()}\n\n${prompt}`);
      if (alone) void send();
      else input?.focus();
    },
  });

  const paletteCommands: Command[] = [
    {
      id: "session.current.attach",
      title: "Attach images or files",
      category: "Session",
      keybinding: "Ctrl+U",
      palette: true,
      icon: PictureIcon,
      enabled: canAttach,
      run: attachFiles,
    },
    {
      id: "session.current.find",
      title: "Find in this chat",
      category: "Session",
      keybinding: "Ctrl+F",
      palette: true,
      icon: SearchIcon,
      enabled: () => turns().length > 0 && !document.activeElement?.closest(".xterm, .cm-editor"),
      run: find,
    },
    {
      id: "session.current.outline",
      title: "Your messages in this chat",
      category: "Session",
      keybinding: "Ctrl+Shift+O",
      palette: true,
      enabled: () => turns().length > 1,
      run: () => openOutline(),
    },
    {
      id: "session.current.previousMessage",
      title: "Go to your previous message",
      category: "Session",
      keybinding: "Alt+ArrowUp",
      enabled: () => turns().length > 1,
      run: () => step(-1),
    },
    {
      id: "session.current.nextMessage",
      title: "Go to your next message",
      category: "Session",
      keybinding: "Alt+ArrowDown",
      enabled: () => turns().length > 1,
      run: () => step(1),
    },
    {
      id: "session.current.detail",
      title: "Change how much the chat shows",
      description: "Summary, normal or everything",
      category: "Session",
      keybinding: "Ctrl+Shift+E",
      palette: true,
      enabled: () => turns().length > 0,
      run: () => chatDetail.step(sessionId),
    },
    {
      id: "session.current.stop",
      title: "Stop the running reply",
      description: "Works while a reply is streaming",
      category: "Session",
      keybinding: "Ctrl+.",
      palette: true,
      icon: StopIcon,
      enabled: () => running() && !stopping() && !settingUp(),
      run: stop,
    },
    {
      id: "session.current.approve",
      title: "Approve the permission request",
      category: "Session",
      keybinding: "Alt+A",
      palette: true,
      icon: AllowIcon,
      enabled: canAnswer,
      run: () => prompt()?.allow(),
    },
    {
      id: "session.current.deny",
      title: "Deny the permission request",
      category: "Session",
      keybinding: "Alt+D",
      palette: true,
      icon: DenyIcon,
      enabled: canAnswer,
      run: () => prompt()?.deny(),
    },
    {
      id: "session.current.mode",
      title: "Change permission mode",
      category: "Session",
      palette: true,
      icon: ShieldIcon,
      options: () =>
        MODE_OPTIONS.map((option) => ({
          label: option.label,
          detail: option.detail,
          current: option.mode === mode(),
          args: option.mode,
        })),
      run: selectMode,
    },
    {
      id: "session.current.model",
      title: "Change model",
      category: "Session",
      palette: true,
      icon: ModelIcon,
      enabled: () => models().length > 0,
      options: () => {
        const chosen = model() ?? "default";
        return modelMenuOptions(models()).map((option) => ({
          label: option.label,
          detail: option.detail,
          current: option.value === chosen || option.alias === chosen,
          args: option.value,
        }));
      },
      run: selectModel,
    },
    {
      id: "session.current.effort",
      title: "Change effort",
      category: "Session",
      palette: true,
      icon: EffortIcon,
      enabled: () => models().length > 0 && levels().length > 0,
      options: () =>
        effortMenuOptions(levels(), defaultEffort(models(), model() ?? "default")).map((option) => ({
          label: option.label,
          detail: option.detail,
          current: option.value === effort() || option.level === effort(),
          args: option.value,
        })),
      run: selectEffort,
    },
    {
      id: "session.current.addFolder",
      title: "Add a folder",
      description: "Let Claude use another folder in this session",
      category: "Session",
      palette: true,
      icon: FolderIcon,
      enabled: () => !readOnly() && !opened()?.worktreeGone && !firstLaunch(),
      run: addFolder,
    },
    {
      id: "session.current.limit",
      title: "Set a spending limit",
      category: "Session",
      palette: true,
      icon: EffortIcon,
      enabled: () => !readOnly() && !opened()?.worktreeGone && !firstLaunch(),
      run: () => openOptions("limit"),
    },
    {
      id: "session.current.style",
      title: "Change style",
      description: "How Claude writes in this session",
      category: "Session",
      palette: true,
      icon: EffortIcon,
      enabled: () => !readOnly() && !opened()?.worktreeGone && !firstLaunch(),
      run: () => openOptions("style"),
    },
    {
      id: "session.current.context",
      title: "How full is this?",
      description: "What fills the conversation, and how to make room",
      category: "Session",
      palette: true,
      enabled: () => !readOnly() && !opened()?.worktreeGone,
      run: () => void setContextView("card"),
    },
    {
      id: "session.current.details",
      title: "Session details",
      description: "What changed, what came out of it and where it works",
      category: "Session",
      keybinding: "Ctrl+I",
      palette: true,
      icon: DetailsIcon,
      enabled: inSession,
      run: toggleDetails,
    },
    {
      id: "session.current.checkpoints",
      title: "Show checkpoints",
      category: "Session",
      palette: true,
      enabled: () => !!checkpoints.latest?.checkpoints.length,
      run: () => setShowCheckpoints((shown) => !shown),
    },
    {
      id: "session.current.revealFolder",
      title: "Show the working folder in File Explorer",
      category: "Session",
      palette: true,
      icon: FolderIcon,
      enabled: () => !!sessionPath(),
      run: revealFolder,
    },
  ];
  offerCommands(sessionId, paletteCommands);

  const otherProject = () => (props.mixed && folder() ? projectFor(folder()) : null);

  return (
    <div class="session-frame" classList={{ "with-panel": showCheckpoints() && !!checkpoints.latest }}>
      <section
        class="session"
        classList={{ empty: !turns().length && !loading(), "first-launch": firstLaunch() }}
        ref={pane}
      >
        <Show when={detailsOpen()}>
          <DetailsCard source={details} onClose={closeDetails} />
        </Show>
        <Show when={finding() !== null && turns().length}>
          <FindBar
            turns={loadedTurns()}
            earlier={earlier()?.state ?? null}
            onEarlier={() => void loadEarlier(sessionId).catch(() => {})}
            start={finding()!}
            reach={chatReach!}
            scroller={scroll.scroller}
            onMove={scroll.letGo}
            onClose={() => {
              setFinding(null);
              input?.focus({ preventScroll: true });
            }}
            onFocus={(focus) => (focusFind = focus)}
          />
        </Show>
        <div class="scroller" ref={scroll.ref} {...scroll.handlers}>
          <Show when={inSession() || worktree() || current.split()}>
            <SessionHeader
              sessionId={sessionId}
              fallbackTitle={details.title()}
              worktree={worktree()}
              onError={sessionFailed}
              onContinue={details.onContinue}
              lead={<Show when={otherProject()}>{(project) => <HeaderTile project={project()} />}</Show>}
            >
              <Show when={!ownWindow}>
                <RunControls place={place()} />
              </Show>
              <SubagentsChip sessionId={sessionId} />
              <SyncControls sync={sync} showBranch={!worktree()} />
              <Show when={turns().length > 1}>
                <OutlineMenu
                  turns={turns()}
                  reading={() => chatReach?.reading()?.turnId ?? null}
                  onPick={(turnId) => void goTo(turnId)}
                  onOpener={(open) => (openOutline = open)}
                />
              </Show>
              <ChatMenu
                sessionId={sessionId}
                canExport={turns().length > 0}
                onFind={find}
                onHandOff={canHandOff() ? () => void handOff() : undefined}
              />
              <button
                type="button"
                class="header-button"
                ref={detailsButton}
                data-details-trigger
                aria-label="Session details"
                aria-expanded={detailsOpen() || workspace.isOpen("details")}
                data-tip="Session details (Ctrl+I)"
                onClick={toggleDetails}
              >
                <DetailsIcon />
              </button>
              <Show when={current.split()}>
                <button
                  type="button"
                  class="header-button"
                  aria-label="Close this side"
                  data-tip={withShortcut("Close this side. Claude goes on working", "session.closeSide")}
                  onClick={() => void executeCommand("session.closeSide", { sessionId })}
                >
                  <svg viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
                  </svg>
                </button>
              </Show>
            </SessionHeader>
            <div class="session-notes">
              <SyncNote sync={sync} />
              <RunNotice place={place()} />
            </div>
          </Show>
          <div class="column">
            <Show when={run()?.setup}>
              {(setup) => (
                <SetupCard
                  setup={setup()}
                  onChoice={(choice) => answerSetup(sessionId, choice)}
                  onStop={() => void stopSetup(sessionId)}
                />
              )}
            </Show>
            <Show
              when={turns().length}
              fallback={
                <Show
                  when={loading()}
                  fallback={
                    <Show
                      when={!firstLaunch()}
                      fallback={
                        <EmptyState
                          icon={<FolderOpenIcon />}
                          title="Open a project to start"
                          body="Each session works inside a folder on this computer."
                          action={
                            <>
                              <button type="button" class="empty-state-button primary" onClick={chooseFolder}>
                                Open folder
                              </button>
                              <span class="empty-state-hint">
                                {dropFolder()
                                  ? `Drop to open ${baseName(dropFolder())}`
                                  : "or drop a folder on this window"}
                              </span>
                            </>
                          }
                        />
                      }
                    >
                      <h1 class="intro" ref={intro}>
                        <Show
                          when={props.onBranch}
                          fallback={
                            <Show when={props.continueFrom} fallback="What should Claude work on?">
                              {(from) => (
                                <>
                                  Continue “{from().title}”
                                  <small class="intro-note">
                                    A new worktree starts from {from().branch}, so its work is already there.
                                  </small>
                                </>
                              )}
                            </Show>
                          }
                        >
                          {(on) => (
                            <>
                              {on().title}
                              <small class="intro-note">
                                Runs on {on().branch} in its own worktree, so the fix lands on that branch.
                              </small>
                            </>
                          )}
                        </Show>
                      </h1>
                    </Show>
                  }
                >
                  <HistorySkeleton phase={loadPhase()} onRetry={() => void openSaved()} />
                </Show>
              }
            >
              <MessageList
                turns={turns()}
                earlier={earlier()}
                onEarlier={() => void loadEarlier(sessionId).catch(() => {})}
                cwd={workingIn()}
                project={folder() ?? ""}
                start={startsIn() ?? undefined}
                scroller={scroll.scroller}
                onLayout={scroll.followEnd}
                atEnd={scroll.pinned}
                sessionId={sessionId}
                detail={chatDetail.of(sessionId)}
                replied={run()?.replied}
                wait={run()?.wait}
                onReveal={(reveal) => (revealTurn = reveal)}
                onReach={(reach) => (chatReach = reach)}
                onAnswerNow={
                  canAnswerLate()
                    ? (tool) => setReopened({ id: tool.id, questions: questionsOf(tool.input) })
                    : undefined
                }
                tools={(turn) => (
                  <MessageTools
                    text={shownPrompt(turn.prompt)}
                    sentAt={turn.sentAt ?? placed().get(turn.id)?.checkpoint.at ?? null}
                    blocked={editBlocked()}
                    onEdit={readOnly() || !hasHistory() || isLinked(turn.prompt) ? undefined : () => edit(turn)}
                    onRewind={
                      readOnly() || !placed().has(turn.id)
                        ? undefined
                        : (anchor) => setRewinding({ ...placed().get(turn.id)!, anchor })
                    }
                  />
                )}
                editing={
                  editedTurn() && {
                    turnId: editedTurn()!.id,
                    editor: () => {
                      const turn = editedTurn()!;
                      const files = () => {
                        const mark = placed().get(turn.id);
                        return mark ? { path: sessionPath(), checkpoint: mark.checkpoint.id } : null;
                      };
                      return (
                        <MessageEditor
                          text={edited()?.text ?? ""}
                          onText={(text) => setEdited({ turnId: turn.id, text })}
                          hasAttachments={turn.attachments.length > 0}
                          replace={replaceFrom(turns(), turn.id)}
                          files={files()}
                          onCancel={() => {
                            setEdited(null);
                            input?.focus();
                          }}
                          onSend={(putBack) => sendAgain(turn, edited()!.text.trim(), putBack)}
                        />
                      );
                    },
                  }
                }
                ending={(turn) => {
                  const ended =
                    running() ||
                    readOnly() ||
                    edited() ||
                    run()?.failure ||
                    run()?.limited ||
                    usageWait() ||
                    opened()?.worktreeGone
                      ? null
                      : goOnAfter(turn, hasHistory());
                  return ended ? (
                    <GoOnRow
                      after={ended}
                      detail={turn.detail}
                      onGoOn={() => (ended === "neverStarted" ? sendUnstarted(turn) : resume())}
                      onStartOver={ended === "neverStarted" ? undefined : () => void runAgain(turn)}
                    />
                  ) : null;
                }}
                mark={(() => {
                  const from = since()?.from;
                  return from?.item ? { turnId: from.turnId, item: from.item, view: sinceView } : null;
                })()}
                before={(turn) => (
                  <>
                    <Show when={since()?.from.turnId === turn.id && !since()?.from.item}>{sinceView()}</Show>
                    <Show when={placed().get(turn.id)}>
                      {(mark) => (
                        <CheckpointMark
                          placed={mark()}
                          canRewind={canRewind()}
                          onRewind={(anchor) => setRewinding({ ...mark(), anchor })}
                        />
                      )}
                    </Show>
                  </>
                )}
              />
            </Show>
          </div>
        </div>
        <div class="dock" ref={dock}>
          <Show when={goingBack()}>
            <div class="jump going-back" role="status">
              <Spinner />
              Loading earlier messages
            </div>
          </Show>
          <Show when={turns().length && !scroll.pinned() && !goingBack()}>
            <Show
              when={stepped()}
              fallback={
                <button type="button" class="jump" onClick={scroll.jumpToEnd}>
                  <svg viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M4 6l4 4 4-4" />
                  </svg>
                  Jump to latest
                </button>
              }
            >
              <div class="stepper" role="group" aria-label="Your messages">
                <button type="button" aria-label="Your previous message" disabled={at() === 0} onClick={() => step(-1)}>
                  <svg viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M4 10l4-4 4 4" />
                  </svg>
                </button>
                <span role="status">
                  {at() + 1} of {turns().length}
                </span>
                <button
                  type="button"
                  aria-label="Your next message"
                  disabled={at() === turns().length - 1}
                  onClick={() => step(1)}
                >
                  <svg viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M4 6l4 4 4-4" />
                  </svg>
                </button>
                <button type="button" onClick={scroll.jumpToEnd}>
                  Latest
                </button>
              </div>
            </Show>
          </Show>
          <div class="column">
            <Show when={notice()}>{(current) => <Banner notice={current()} onDismiss={() => setNotice(null)} />}</Show>
            <Show when={!usageWait() && blockingOf(account())}>
              {(limit) => (
                <LimitBanner limit={limit()} now={usageNow()}>
                  <Show when={!readOnly()}>
                    <OtherAccount
                      except={account()}
                      onUse={(id) => void (hasHistory() ? goOnWith(id) : useAccount(id))}
                    />
                  </Show>
                </LimitBanner>
              )}
            </Show>
            <Show when={account() === claudeAccounts.inUse()}>
              <LimitWarning />
            </Show>
            <Show when={!goneSeen() && goneStyle()}>
              {(gone) => (
                <Strip
                  icon={
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <path d="M2.5 3.5h11v7.5H7L4 13.5V11H2.5z" />
                    </svg>
                  }
                  title={`“${styleLabel(gone())}” is gone`}
                  body="Its file isn't here. Claude uses Default for now."
                  onDismiss={dismissGone}
                >
                  <button type="button" class="strip-button" onClick={() => openOptions("style")}>
                    Pick another
                  </button>
                </Strip>
              )}
            </Show>
            <HandedOffStrip sessionId={sessionId} />
            <WaitStrips
              sessionId={sessionId}
              limit={usageWait()}
              failure={(!running() && !readOnly() && run()?.failure) || null}
              modelLabel={(family) => modelOf(family)?.displayName ?? null}
              onSwitch={switchModel}
              otherAccount={<OtherAccount except={account()} onUse={(id) => void goOnWith(id)} />}
              onSignIn={() => void signIn()}
              onStopWaiting={() => void stop()}
              onRetry={() => resume()}
              onNewSession={() => void handOff()}
            />
            <WaitingSessions sessionId={sessionId} onError={sessionFailed} />
            <Show when={!running()}>
              <SleepStrip sessionId={sessionId} onError={sessionFailed} />
            </Show>
            <Show when={!readOnly() && !opened()?.worktreeGone}>
              <SpendingStrips
                sessionId={sessionId}
                spent={spent()}
                running={running()}
                onLimit={(limit) => void changeSettings({ limit })}
                onChange={() => openOptions("limit")}
              />
              <Show when={fastPaused()}>
                <Strip
                  icon={<BoltIcon />}
                  title="Fast replies are off for now"
                  body="You've used up the fast allowance. Claude goes on at normal speed until it's back."
                  onDismiss={() => setFastNoted(true)}
                />
              </Show>
              <Show when={folderNote()}>
                {(note) => (
                  <Strip
                    icon={<FolderIcon />}
                    title={note().title}
                    body={note().body}
                    onDismiss={() => setFolderNote(null)}
                  >
                    <Show when={note().again}>
                      <button type="button" class="strip-button" onClick={() => void addFolder()}>
                        Choose again
                      </button>
                    </Show>
                  </Strip>
                )}
              </Show>
            </Show>
            <Show when={!readOnly() && nearlyFull() && !run()?.failure}>
              <Strip
                icon={<FullIcon />}
                title={`This conversation is ${context.percent()}% full`}
                body="A fresh session costs less per message"
                onDismiss={() => setFullNoted((noted) => new Set(noted).add(sessionId))}
              >
                <button type="button" class="strip-button" onClick={() => void handOff()}>
                  Hand off…
                </button>
              </Strip>
            </Show>
            <Show when={!readOnly() && startGone()}>
              <Strip
                failed
                title={`The folder ${baseName(startsIn()!)} isn't there anymore`}
                body="Claude starts there for this project"
              >
                <Show when={!saved && !hasHistory()}>
                  <button
                    type="button"
                    class="strip-button"
                    onClick={() => void executeCommand("project.showSettings", { path: folder() })}
                  >
                    Project settings
                  </button>
                </Show>
              </Strip>
            </Show>
            <Show when={!readOnly() && held.names().length}>
              <Strip
                icon={<PlugIcon />}
                title={`This project wants to use ${held.names().length === 1 ? "a connector" : `${held.names().length} connectors`}`}
                body="Off until you say yes"
                onDismiss={held.dismiss}
              >
                <button type="button" class="strip-button" onClick={() => void executeCommand("config.connectors")}>
                  Look
                </button>
              </Strip>
            </Show>
            <Show when={!readOnly() && heldHooks().names().length}>
              <Strip
                icon={<HookIcon />}
                title={`This project wants to run ${heldHooks().names().length === 1 ? "a hook" : `${heldHooks().names().length} hooks`} on your computer`}
                body="Until you decide, no hooks run in it, not even yours"
                onDismiss={() => heldHooks().dismiss()}
              >
                <button
                  type="button"
                  class="strip-button"
                  onClick={() => void executeCommand("config.hooks", hooksPlace())}
                >
                  Look
                </button>
              </Strip>
            </Show>
            <Show when={!readOnly()}>
              <SameFilesStrip sessionId={sessionId} />
              <ConnectorStrip trouble={trouble} busy={context.busy()} onError={sessionFailed} />
            </Show>
            <Show when={turnedOff()}>
              {(off) => (
                <Strip
                  icon={<PlugIcon />}
                  title={`${connectorName(off().name)} is off in this session`}
                  body={`Frees ${tokensText(off().tokens)} from your next message`}
                  onDismiss={() => setTurnedOff(null)}
                >
                  <button type="button" class="strip-button" onClick={() => void turnConnector(off().name, true)}>
                    Undo
                  </button>
                </Strip>
              )}
            </Show>
            <Show when={tooLong()}>
              {(other) => (
                <Strip
                  icon={<FullIcon />}
                  title={`Too long for ${modelLabel(models(), other())}`}
                  body={`It holds ${tokensText(windowOf(other()) ?? 0)}, and this is ${tokensText(context.reading()?.used ?? 0)}.`}
                  onDismiss={() => setTooLong(null)}
                >
                  <button
                    type="button"
                    class="strip-button"
                    disabled={running()}
                    onClick={() => setContextView("shorten")}
                  >
                    Shorten first
                  </button>
                </Strip>
              )}
            </Show>
            <Show when={permissions()[0]} keyed>
              {(request) => (
                <Show
                  when={!isQuestion(request)}
                  fallback={
                    <QuestionPrompt
                      requestId={request.requestId}
                      questions={questionsOf(request.input)}
                      queued={permissions().length}
                      answering={answering()}
                      onAnswer={(answers) =>
                        answerPermission(request, {
                          decision: "allow",
                          input: answeredInput(request.input, questionsOf(request.input), answers),
                        })
                      }
                      onLeave={() => input?.focus()}
                    />
                  }
                >
                  <PermissionPrompt
                    request={request}
                    from={askedBy(turns(), request)}
                    cwd={sessionPath()}
                    queued={permissions().length}
                    answering={answering()}
                    previousPlan={sentBackPlan(turns(), request.requestId)}
                    others={othersLike(request).length}
                    onAnswer={(reply, others) => answerPermission(request, reply, others ? othersLike(request) : [])}
                    onReady={setPrompt}
                    onGone={(gone) => setPrompt((shown) => (shown === gone ? null : shown))}
                  />
                </Show>
              )}
            </Show>
            <Show when={canAnswerLate() && reopened()} keyed>
              {(late) => (
                <QuestionPrompt
                  late
                  requestId={late.id}
                  questions={late.questions}
                  queued={0}
                  answering={false}
                  onAnswer={(answers) => answerLate(late.questions, answers)}
                  onLeave={() => input?.focus()}
                />
              )}
            </Show>
            <Show when={!readOnly() && !opened()?.worktreeGone}>
              <ProgressLine
                sessionId={sessionId}
                turns={turns()}
                asking={permissions().length > 0}
                onLeave={() => input?.focus()}
              />
              <QueueList
                sessionId={sessionId}
                running={running()}
                asking={permissions().length > 0}
                paused={isPaused(run())}
                atLimit={!running() && sessionSettings.atLimit(sessionId)}
                canStop={canInterrupt()}
                onSendNow={sendNow}
                onSendUnsent={sendUnsent}
                onSendNew={(text, attachments) => {
                  if (!running()) rememberStart(startSettings());
                  userWrote(sessionId);
                  queues.add(sessionId, text, false, attachments);
                }}
                onLeave={() => input?.focus()}
                ref={(focusLast) => (focusLastWaiting = focusLast)}
              />
            </Show>
            <Show
              when={!readOnly() && !opened()?.worktreeGone}
              fallback={
                opened()?.worktreeGone ? (
                  <WorktreeGoneNote
                    onNew={() => {
                      if (folder()) currentProject.set(folder());
                      current.startNew();
                    }}
                  />
                ) : (
                  <ReadOnlyNote onContinue={continueHere} />
                )
              }
            >
              <Composer
                value={draft()}
                folder={sessionPath() || folder() || home()}
                commandsFolder={startsIn() ?? undefined}
                session={sessionId}
                touched={() => touchedPaths(turns(), sessionPath()).reverse()}
                own={{
                  context: () => setContextView("card"),
                  clear: () => current.startNew(),
                  handoff: canHandOff() ? () => void handOff() : undefined,
                }}
                tray={tray}
                sending={sending()}
                onAttach={() => void attachFiles()}
                onAddFolder={() => void addFolder()}
                busy={running()}
                stopping={stopping() || settingUp()}
                paused={isPaused(run())}
                held={Boolean(blockingOf(account()))}
                onInput={setDraft}
                onSend={send}
                onStop={stop}
                canInterrupt={canInterrupt()}
                onUp={() => focusLastWaiting()}
                recall={recall}
                suggestion={suggestion()}
                onSuggestionGone={() => runs.dropSuggestion(sessionId)}
                textareaRef={(el) => (input = el)}
                formRef={(el) => (composer = el)}
                dropHint={dropFolder() && `Work in ${baseName(dropFolder())}`}
                lead={
                  <>
                    <PermissionMenu
                      mode={mode()}
                      follow={
                        canFollow()
                          ? {
                              on: project.follows("permissionMode"),
                              mode: project.defaults().permissionMode ?? "default",
                              onPick: () => project.follow("permissionMode"),
                            }
                          : undefined
                      }
                      onMode={selectMode}
                    />
                    <Show when={settings().folders.length}>
                      <FoldersMenu
                        own={folder() ? sessionPath() : ""}
                        folders={settings().folders}
                        home={home()}
                        running={running()}
                        checkFolders={checkFolders}
                        busyElsewhere={busyElsewhere}
                        onAdd={() => void addFolder()}
                        onRemove={(path) => void changeSettings({ folders: without(settings().folders, path) })}
                        onLeave={() => input?.focus()}
                      />
                    </Show>
                    <Show when={!locked() && !props.samePlace}>
                      <FolderMenu
                        folder={folder()}
                        pinned={folders.pinned()}
                        recent={folders.recent()}
                        home={home()}
                        locked={locked()}
                        sessionPath={sessionPath()}
                        checkFolders={checkFolders}
                        onSelect={selectFolder}
                        onClear={() => {
                          folders.clear();
                          input?.focus();
                        }}
                        onBrowse={chooseFolder}
                        onForget={folders.forget}
                        onTogglePin={folders.togglePin}
                        onClearRecent={folders.clearRecent}
                        onReveal={revealFolder}
                        onCopy={copyFolder}
                      />
                    </Show>
                    <Show when={!locked() && !props.onBranch && !props.samePlace && branches()}>
                      {(found) => (
                        <WorktreeMenu
                          project={folder()}
                          where={where()}
                          branch={branchName()}
                          startFrom={startFrom()}
                          branches={found().all}
                          onWhere={chooseWhere}
                          onBranch={setTypedBranch}
                          onStartFrom={setChosenBase}
                        />
                      )}
                    </Show>
                    <StartsIn start={startsIn()} work={sessionPath()} />
                  </>
                }
                tools={
                  <div class="composer-tools">
                    <ContextMeter
                      context={context}
                      view={contextView()}
                      onView={setContextView}
                      tools={tools()}
                      shortened={shortened()}
                      blocked={running() ? "Claude is still replying" : hasHistory() ? null : "Nothing to shorten yet"}
                      onShorten={(keep) => void shorten(keep)}
                      onContinue={() => void handOff()}
                      onShowShortened={async () => {
                        scroll.letGo();
                        const at = shortened();
                        if (!at || !(await reachBack(turns().findIndex(({ id }) => id === at.turnId)))) return;
                        revealTurn(at.turnId);
                      }}
                      onTurnOff={(name, tokens) => {
                        setContextView(null);
                        void turnConnector(name, false, tokens);
                      }}
                      onLeave={() => input?.focus()}
                    />
                    <SessionOptions
                      models={models()}
                      model={model() ?? "default"}
                      effort={effort()}
                      levels={models().length ? levels() : []}
                      follow={canFollow() ? followOptions(project, projectFor(folder()).name) : undefined}
                      folder={
                        locked() && sessionPath()
                          ? { path: sessionPath(), onReveal: revealFolder, onCopy: copyFolder }
                          : undefined
                      }
                      usage={usage()}
                      extras={extras()}
                      onReady={(open) => (openOptions = open)}
                      style={ownStyle()}
                      account={accountChoice()}
                      modelNote={(other) => {
                        const reading = context.started() && context.reading();
                        return reading ? modelNote(reading.used, reading.max, windowOf(other)) : null;
                      }}
                      onModel={selectModel}
                      onEffort={selectEffort}
                    />
                  </div>
                }
              />
            </Show>
          </div>
        </div>
        <DropOverlay dragged={dragged()} />
      </section>
      <AttachmentViewer />
      <Show when={makingStyle()}>
        {/* A new worktree wouldn't have a file that was only just added to the project. */}
        <MakeStyle
          folder={startsIn() ?? (inWorktree() ? "" : sessionPath())}
          onMade={pickStyle}
          onClose={() => setMakingStyle(false)}
        />
      </Show>
      <Show when={showCheckpoints() && checkpoints.latest}>
        {(found) => (
          <CheckpointsPanel
            checkpoints={found().checkpoints}
            nowFiles={found().nowFiles}
            nowPrompt={titleOf(turns().at(-1)) ?? null}
            checkedAt={checkedAt()}
            selected={rewinding()?.checkpoint.id ?? null}
            canRewind={canRewind()}
            onSelect={setRewinding}
            onClose={() => setShowCheckpoints(false)}
          />
        )}
      </Show>
      <Show when={rewinding()}>
        {(target) => (
          <RewindPopover
            target={target()}
            path={sessionPath()}
            conversationBlocked={(() => {
              const cut = conversationCut(turns(), placed(), target().checkpoint.id);
              return "reason" in cut ? cut.reason : null;
            })()}
            onClose={() => setRewinding(null)}
            onRewind={(choice) => rewind(target(), choice)}
          />
        )}
      </Show>
    </div>
  );
}

function HistorySkeleton(props: { phase: LoadPhase; onRetry: () => void }) {
  return (
    <Show when={props.phase !== "quiet"}>
      <Show when={props.phase === "slow"}>
        <LoadNote
          title="Still loading this session"
          body="This is taking longer than usual."
          onRetry={() => props.onRetry()}
        />
      </Show>
      <Busy label="Loading the conversation" class="history-skeleton" still={props.phase === "slow"}>
        <Skeleton width="58%" height="34px" style={{ "align-self": "flex-end", "border-radius": "16px" }} />
        <div class="history-skeleton-lines">
          <Skeleton width="92%" />
          <Skeleton width="84%" />
          <Skeleton width="60%" />
        </div>
        <div class="history-skeleton-tool">
          <Skeleton width="14px" height="14px" style={{ "border-radius": "4px" }} />
          <Skeleton width="40px" />
          <Skeleton style={{ flex: "1" }} />
        </div>
      </Busy>
    </Show>
  );
}
