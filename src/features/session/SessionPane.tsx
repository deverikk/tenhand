import { homeDir } from "@tauri-apps/api/path";
import { createEffect, createResource, createSignal, on, onCleanup, onMount, Show } from "solid-js";
import { commands, events, executeCommand, type Command } from "../../core";
import { LimitBanner, LimitWarning, plan } from "../usage";
import { Banner, type Notice } from "./Banner";
import { Composer, type SendWhen } from "./Composer";
import { WorktreeMenu, type Where } from "./WorktreeMenu";
import { SessionHeader, type WorktreePlace } from "./SessionHeader";
import { SetupCard } from "./SetupCard";
import { answerSetup, prepareWorktree, stopSetup } from "./prepareWorktree";
import { WorktreesPage } from "./WorktreesPage";
import { RunningPage } from "./RunningPage";
import { branchFromMessage, continuationPrompt, samePlacePrompt, type Branches, type Worktree } from "./worktrees";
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
  LoadHistory,
  SaveWorktreeSession,
  OpenedSession,
  RespondPermission,
  SetEffort,
  SetMode,
  SetModel,
  StartSession,
  StopSession,
} from "./feature";
import { DropOverlay } from "./DropOverlay";
import { createDrop } from "./fileDrop";
import { AttachmentViewer } from "./AttachmentViewer";
import { PictureIcon } from "./AttachmentTiles";
import { labelOf, quotedPath } from "./attachments";
import { createTray, relocate } from "./attachmentTray";
import { FolderMenu } from "./FolderMenu";
import type { SessionSummary } from "./history";
import { baseName, projectFolder } from "./paths";
import { createFolderState, currentProject } from "./folderState";
import { MessageList } from "./MessageList";
import { composerDraft, composerFocus } from "./composerDraft";
import { conversationCut, placeCheckpoints, rewindLabel, type Checkpoints, type RewindChoice } from "./checkpoints";
import { CheckpointMark, CheckpointsPanel, RewindPopover, type RewindTarget } from "./Rewind";
import { turnsFromHistory, type Turn } from "./messages";
import { keepDefaultEfforts, loadSavedModels, matchModel, modelLabel, modelMenuOptions, saveModels } from "./models";
import { isSessionMode, MODE_OPTIONS, modeLabel } from "./modes";
import { fadeOutCopy, slideFrom } from "./motion";
import { PermissionPrompt, type PromptControls } from "./PermissionPrompt";
import { PLAN_TOOL, sentBackPlan } from "./plan";
import { QuestionPrompt } from "./QuestionPrompt";
import { answeredInput, answerMessage, isQuestion, questionsOf, type Answer, type Question } from "./questions";
import { ProjectHome } from "./ProjectHome";
import { ReadOnlyNote, WorktreeGoneNote } from "./ReadOnlyNote";
import { PermissionMenu, SessionOptions } from "./SessionOptions";
import { rememberStart, resumeSession } from "./resume";
import { queues } from "./messageQueue";
import { QueueList } from "./QueueList";
import { isPaused, runs } from "./runs";
import { WaitStrips } from "./WaitStrips";
import type {
  ModelOption,
  PermissionMode,
  PermissionReply,
  PermissionRequest,
  SessionMessage,
  SessionMode,
  Attachment,
} from "./protocol";
import { createFollowScroll } from "./scroll";
import { EmptyState, FolderOpenIcon } from "../../ui/EmptyState";
import { Busy, createLoadPhase, LoadNote, Skeleton, type LoadPhase } from "../../ui/Loading";
import { AllowIcon, DenyIcon, EffortIcon, FolderIcon, ModelIcon, ShieldIcon, StopIcon } from "../../ui/commandIcons";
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
            <Show when={current.running()} keyed fallback={<SessionView />}>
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
    <Show when={current.session()} keyed>
      {(session) => (
        <SessionPane
          sessionId={session.id}
          saved={session.saved}
          start={session.start}
          continueFrom={session.continueFrom}
          onBranch={session.onBranch}
          samePlace={session.samePlace}
        />
      )}
    </Show>
  );
}

const titleOf = (turn: Turn | undefined) => turn && labelOf(turn.prompt, turn.attachments).split("\n")[0];

function SessionPane(props: {
  sessionId: string;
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
    setDraft(text);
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
  const [loading, setLoading] = createSignal(saved && !live);
  const [readOnly, setReadOnly] = createSignal(false);
  const loadPhase = createLoadPhase(loading);
  const run = () => runs.get(sessionId);
  const turns = () => run()?.turns ?? [];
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
  const [reopened, setReopened] = createSignal<{ id: string; questions: Question[] } | null>(null);
  const canAnswerLate = () => !running() && !readOnly() && !opened()?.worktreeGone;
  const usage = () => run()?.usage ?? null;
  const notice = () => sidecarNotice() ?? run()?.notice ?? null;
  const levels = () => effortLevels(models(), model() ?? "default");
  const running = () => runs.running(sessionId);
  const locked = () => saved || hasHistory() || running();
  const folder = () => run()?.folder ?? (saved ? (opened()?.folder ?? "") : folders.folder());
  const sessionPath = () => workingIn() || folder();
  const settingUp = () => {
    const status = run()?.setup?.status;
    return status === "running" || status === "failed";
  };

  const [branches] = createResource(
    () => !locked() && folder(),
    (repo) => executeCommand<Branches>("project.listBranches", { repo }).catch(() => null),
  );
  const [where, setWhere] = createSignal<Where>("worktree");
  const [typedBranch, setTypedBranch] = createSignal<string | null>(null);
  const [chosenBase, setChosenBase] = createSignal<string | null>(null);
  const branchName = () => typedBranch() ?? branchFromMessage(draft());
  const startFrom = () => chosenBase() ?? branches()?.current ?? branches()?.all[0] ?? "HEAD";
  const inWorktree = () => !locked() && !props.samePlace && !!branches() && where() === "worktree";
  const [madeWorktree, setMadeWorktree] = createSignal<WorktreePlace | null>(null);
  const worktree = (): WorktreePlace | null => {
    const saved = opened();
    if (madeWorktree() || !saved?.worktree) return madeWorktree();
    return { path: saved.worktree, base: saved.worktreeBase, branch: saved.worktreeBranch, port: saved.port };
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
      currentProject.set(projectFolder(session.folder) ?? "");
      setReadOnly(session.imported);
      setSavedCwd(session.cwd);
      setModel(session.model);
      setEffort(session.effort ?? DEFAULT_EFFORT);
      if (live) return;
      await executeCommand("session.loadHistory", { sessionId, cwd: session.cwd } satisfies LoadHistory);
    } catch (error) {
      setLoading(false);
      sessionFailed(String(error));
    }
  }

  function showHistory(history: SessionMessage[]) {
    const restored = turnsFromHistory(history, workingIn(), opened()?.outcome ?? null, opened()?.resumeAt);
    runs.restore(sessionId, restored, history.length > 0);
    setLoading(false);
    scroll.jumpToEnd();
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
    if (live) scroll.jumpToEnd();
    if (props.start) begin(props.start);
    if (props.continueFrom) {
      folders.select(props.continueFrom.project);
      setWhere("worktree");
      setChosenBase(props.continueFrom.branch);
      input?.focus();
    }
    if (props.samePlace) {
      if (props.samePlace.folder) folders.select(props.samePlace.folder);
      setMadeWorktree(props.samePlace.worktree);
      input?.focus();
    }
    if (props.onBranch) {
      folders.select(props.onBranch.project);
      setWhere("worktree");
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
      if (command.type === "session.history") {
        setLoading(false);
        return sessionFailed(`Couldn't load this session's messages: ${message}`);
      }
    } else if (event.type === "session.history" && event.payload.sessionId === sessionId) {
      showHistory(event.payload.messages);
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
  const [rewinding, setRewinding] = createSignal<RewindTarget | null>(null);
  const canRewind = () => !running() && !loading() && !readOnly() && !!sessionPath();

  async function rewind(target: RewindTarget, choice: RewindChoice) {
    const path = sessionPath();
    const cut = choice === "code" ? null : conversationCut(turns(), placed(), target.checkpoint.id);
    if (cut && "reason" in cut) throw new Error(cut.reason);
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
  const placed = () =>
    placeCheckpoints(
      turns().map(({ id, prompt, attachments }) => ({ id, prompt: labelOf(prompt, attachments) })),
      checkpoints.latest?.checkpoints ?? [],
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
    followMode(next);
    if (!running()) return;
    try {
      await executeCommand("session.setMode", { sessionId, mode: next } satisfies SetMode);
    } catch (error) {
      sessionFailed(`Couldn't switch to ${modeLabel(next)}: ${String(error)}`);
    }
  };

  const selectModel = async (next: string) => {
    setModel(next);
    if (!running()) return;
    try {
      await executeCommand("session.setModel", { sessionId, model: next } satisfies SetModel);
    } catch (error) {
      sessionFailed(`Couldn't switch to ${modelLabel(models(), next)}: ${String(error)}`);
    }
  };

  const selectEffort = async (next: EffortChoice) => {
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

  const checkFolders = (paths: string[]) => executeCommand<boolean[]>("session.foldersExist", { paths });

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
  onCleanup(() => !sending() && tray.discard());

  const canAttach = () => !readOnly() && !opened()?.worktreeGone && !firstLaunch();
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
    if (tray.items().length) {
      setSending(true);
      const complete = await tray.settle().finally(() => setSending(false));
      if (!complete) return;
    }
    const prompt = draft().trim();
    if (!prompt && !tray.ready().length) return;
    let attachments = tray.release();
    if (running()) {
      setDraft("");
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
        : props.samePlace && !resume
          ? samePlacePrompt(prompt, props.samePlace.title)
          : prompt;
    const shared = resume ? null : props.samePlace?.worktree;
    runs.begin(sessionId, sent, folder(), attachments);
    setDraft("");
    setReopened(null);
    slideFrom(dock, dockTop);
    scroll.jumpToEnd();

    const current = mode();
    try {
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
    if (start.mode) followMode(start.mode);
    if (start.model) setModel(start.model);
    if (start.effort) setEffort(start.effort);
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
      for (const { requestId } of [request, ...others]) {
        await executeCommand("session.respondPermission", {
          sessionId,
          requestId,
          ...reply,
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

  const modelOf = (family: string) =>
    models().find((option) => `${option.value} ${option.displayName}`.toLowerCase().includes(family));

  const switchModel = (family: string) => {
    const other = modelOf(family);
    if (!other) return;
    setModel(other.value);
    resume({ model: other.value });
  };

  const startOver = () =>
    current.startInSamePlace({
      title: titleOf(turns()[0])?.slice(0, 80) || "Untitled session",
      folder: folder(),
      worktree: worktree(),
    });

  const usageWait = () => {
    const wait = run()?.wait;
    return wait?.kind === "limit" ? wait : null;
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
  const registered = paletteCommands.map((command) => commands.register(command));
  onCleanup(() => registered.forEach((command) => command.dispose()));

  return (
    <div class="session-frame" classList={{ "with-panel": showCheckpoints() && !!checkpoints.latest }}>
      <section
        class="session"
        classList={{ empty: !turns().length && !loading(), "first-launch": firstLaunch() }}
        ref={pane}
      >
        <div class="scroller" ref={scroll.ref} {...scroll.handlers}>
          <Show when={worktree()}>
            {(place) => (
              <SessionHeader
                sessionId={sessionId}
                fallbackTitle={titleOf(turns()[0]) || "New session"}
                worktree={place()}
                onError={sessionFailed}
                onContinue={(from) => current.continueIn({ ...from, project: folder() })}
              />
            )}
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
                            <Show
                              when={props.continueFrom}
                              fallback={
                                <Show when={props.samePlace} fallback="What should Claude work on?">
                                  {(from) => (
                                    <>
                                      Continue “{from().title}”
                                      <small class="intro-note">
                                        Works in the same folder, so the files are where you left them.
                                      </small>
                                    </>
                                  )}
                                </Show>
                              }
                            >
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
                cwd={workingIn()}
                project={folder() ?? ""}
                scroller={scroll.scroller}
                onLayout={scroll.followEnd}
                wait={run()?.wait}
                onAnswerNow={
                  canAnswerLate()
                    ? (tool) => setReopened({ id: tool.id, questions: questionsOf(tool.input) })
                    : undefined
                }
                before={(turn) => (
                  <Show when={placed().get(turn.id)}>
                    {(mark) => (
                      <CheckpointMark
                        placed={mark()}
                        canRewind={canRewind()}
                        onRewind={(anchor) => setRewinding({ ...mark(), anchor })}
                      />
                    )}
                  </Show>
                )}
              />
            </Show>
          </div>
        </div>
        <div class="dock" ref={dock}>
          <Show when={turns().length && !scroll.pinned()}>
            <button type="button" class="jump" onClick={scroll.jumpToEnd}>
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M4 6l4 4 4-4" />
              </svg>
              Jump to latest
            </button>
          </Show>
          <div class="column">
            <Show when={notice()}>{(current) => <Banner notice={current()} onDismiss={() => setNotice(null)} />}</Show>
            <Show when={!usageWait() && plan.blocking()}>
              {(limit) => <LimitBanner limit={limit()} now={plan.now()} />}
            </Show>
            <LimitWarning />
            <WaitStrips
              limit={usageWait()}
              failure={(!running() && !readOnly() && run()?.failure) || null}
              modelLabel={(family) => modelOf(family)?.displayName ?? null}
              onSwitch={switchModel}
              onStopWaiting={() => void stop()}
              onRetry={() => resume()}
              onNewSession={startOver}
            />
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
              <QueueList
                sessionId={sessionId}
                running={running()}
                asking={permissions().length > 0}
                paused={isPaused(run())}
                canStop={canInterrupt()}
                onSendNow={sendNow}
                onSendUnsent={sendUnsent}
                onSendNew={(text, attachments) => {
                  if (!running()) rememberStart(startSettings());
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
                tray={tray}
                sending={sending()}
                onAttach={() => void attachFiles()}
                busy={running()}
                stopping={stopping() || settingUp()}
                paused={isPaused(run())}
                held={Boolean(plan.blocking())}
                onInput={setDraft}
                onSend={send}
                onStop={stop}
                canInterrupt={canInterrupt()}
                onUp={() => focusLastWaiting()}
                textareaRef={(el) => (input = el)}
                formRef={(el) => (composer = el)}
                dropHint={dropFolder() && `Work in ${baseName(dropFolder())}`}
                lead={
                  <>
                    <PermissionMenu mode={mode()} onMode={selectMode} />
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
                          onWhere={setWhere}
                          onBranch={setTypedBranch}
                          onStartFrom={setChosenBase}
                        />
                      )}
                    </Show>
                  </>
                }
                tools={
                  <div class="composer-tools">
                    <SessionOptions
                      models={models()}
                      model={model() ?? "default"}
                      effort={effort()}
                      levels={models().length ? levels() : []}
                      folder={
                        locked() && sessionPath()
                          ? { path: sessionPath(), onReveal: revealFolder, onCopy: copyFolder }
                          : undefined
                      }
                      usage={usage()}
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
