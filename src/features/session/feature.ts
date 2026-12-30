import { Channel, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import { batch, createEffect, createMemo, createRoot, on, onCleanup } from "solid-js";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import {
  activePage,
  panes,
  executeCommand,
  ownWindow,
  ownWindows,
  workspace,
  fixedShortcuts,
  sidebarShown,
  toDisposable,
  workspaceShown,
  type Feature,
} from "../../core";
import type {
  Attachment,
  EffortLevel,
  HostEvent,
  PermissionReply,
  SessionMode,
  SessionOptions,
  SidecarEvent,
} from "./protocol";
import type { Repository } from "./repositories";
import { runningScope } from "./runningScope";
import { ALL_PROJECTS, changeView, current, type OnBranch, type Side } from "./current";
import { lastSession } from "./lastSession";
import { saveSplit } from "./savedSplit";
import { focusNextPane } from "../../ui/nextPane";
import { diffFocus } from "./diffFocus";
import { ExportDialog } from "./ExportDialog";
import { handedOff, onceTakenOver, type StartHandoff } from "./handoff";
import { HandoffDialog } from "./HandoffDialog";
import { setExporting, type Exporting } from "./exporting";
import { suggesting } from "./suggestion";
import {
  composerDraft,
  composerFocus,
  composerLines,
  composerParts,
  type PageParts,
  type TerminalLines,
} from "./composerDraft";
import { LinkCard } from "./LinkCard";
import { DiagramViewer } from "./DiagramViewer";
import { FileLinks } from "./FileLinks";
import { fileSearch, type LookFor } from "./fileBrowser";
import { FileIcon, FilePane } from "./FilePane";
import { OutputPane, TerminalIcon } from "./OutputPane";
import { shownFiles, type ShownFile } from "./shownFile";
import { shownOutputs, type ShownOutput } from "./shownOutput";
import { isPaused, runs } from "./runs";
import { noteBackup, sessionSettings } from "./sessionSettings";
import { drafts, loadDrafts } from "./drafts";
import { taskOutputs, type ReadTaskOutput } from "./taskOutputs";
import { shownSubagents } from "./shownSubagent";
import { SubagentIcon } from "./SubagentCard";
import { SubagentPane } from "./SubagentPane";
import { loadQueues, queues } from "./messageQueue";
import { askConfirm } from "../../ui/confirm";
import type { Branches, ListedWorktree, Worktree, WorktreeStatus } from "./worktrees";
import type { CommandEnd } from "./setup";
import type { Changes, FileStatus, FileVersions } from "./review";
import { draftCommitMessage, type CommitOutcome, type LastCommit, type Uncommitted } from "./commit";
import type { FileParts, PickedParts } from "./commitParts";
import type { MergeCheck, Merged } from "./merge";
import type { Checkpoints, GoingBack } from "./checkpoints";
import type { Discarded, Lines } from "./discard";
import { parseReplies, type NewComment, type ReviewComment } from "./comments";
import { currentProject } from "./folderState";
import { archivedText, reasonText } from "./archive";
import { archiveSettings } from "./archiveSettings";
import { archiveView } from "./archiveView";
import { createAutoArchive } from "./autoArchive";
import { ClosedStrip } from "./ClosedStrip";
import { forgetClosed, loadCutOff } from "./cutOff";
import { SessionList } from "./SessionList";
import type { CutOff } from "./waits";
import { QuietStrip } from "./QuietStrip";
import { selection } from "./selection";
import { sessionPulls } from "./sessionPulls";
import { SessionsIcon } from "./SessionsIcon";
import {
  deleteWarning,
  sessionPlace,
  sessionTitle,
  type Outcome,
  type SearchHit,
  type SessionSummary,
} from "./history";
import { answerSessions, dropWaiting, followLinked, readLinks, reportsBack, waitingFor } from "./linkedStore";
import { noteViewed, switchOrder } from "./switcher";
import { createUnread } from "./unread";
import { baseName, projectFolder } from "./paths";
import { projectKey, switcherProjects } from "./projects";
import type { ProjectChoice } from "./ProjectSwitcher";
import { CurrentSession } from "./SessionPane";
import { ChatIcon } from "./ChatIcon";
import { announceClaudeReviews, registerClaudeReview } from "./claudeReviewFeature";
import { rememberSettings, rememberStart, resumeAfterLimits, resumeSession, sendTurn } from "./resume";
import { stopSession } from "./stopSession";
import { ViewBar } from "./ViewBar";
import { anySleeping, forgetWakeups, loadWakeups, nextWakeup, wakeOnTime, wakeups } from "./wakeupStore";
import { joinMain, relayToWindows, serveWindows } from "./windows";
import { startInFolder, startInWorktree, type StartInFolder, type StartInWorktree } from "./startInWorktree";
import { DetailsIcon, DetailsPane } from "./SessionDetails";
import { DiffIcon, DiffPane } from "./DiffPane";
import {
  FileIcon as OneFileIcon,
  PlusIcon,
  ProjectIcon,
  RestartIcon,
  SearchIcon,
  SlidersIcon,
  SplitIcon,
  SwitchIcon,
  WindowIcon,
} from "../../ui/commandIcons";

export type ChannelEvent = SidecarEvent | HostEvent;

declare module "../../core/events" {
  interface EventMap {
    "sidecar.event": ChannelEvent;
    // The session on screen; null while a project's home is shown instead.
    "session.viewed": { sessionId: string | null };
    "session.deleted": { sessionId: string };
    "session.archived": { sessionIds: string[] };
    "review.commentsChanged": { sessionId: string };
  }
}

export interface StartSession {
  sessionId: string;
  cwd: string | null;
  worktree?: string;
  worktreeBase?: string;
  worktreeBranch?: string;
  port?: number;
  prompt: string;
  attachments?: Attachment[];
  resume: boolean;
  permissionMode?: SessionMode;
  model?: string;
  effort?: EffortLevel;
  /** A turn that fixes a pull request by itself: it may spend this much, and can't push or use GitHub. */
  fixing?: { budget: number };
}

export interface SaveWorktreeSession {
  sessionId: string;
  folder: string | null;
  worktree: string;
  worktreeBase: string;
  worktreeBranch: string;
  port: number | null;
  prompt: string;
  attachments?: Attachment[];
  model?: string;
  effort?: EffortLevel;
}

// Where the session on screen works, for panes that open things there.
export interface SessionPlace {
  sessionId: string;
  cwd: string | null;
  branch: string | null;
  port: number | null;
}

export interface AllocatedPort {
  port: number;
  busy: number[];
}

export interface PortRange {
  first: number;
  last: number;
  inUse: number;
}

export interface OpenedSession {
  folder: string | null;
  cwd: string;
  worktree: string | null;
  worktreeBase: string | null;
  worktreeGone: boolean;
  worktreeBranch: string | null;
  port: number | null;
  model: string | null;
  effort: EffortLevel | null;
  outcome: Outcome | null;
  cutOff: CutOff | null;
  imported: boolean;
  resumeAt: string | null;
  options: SessionOptions;
  costUsd: number;
  /** Where Claude starts it, when that isn't `cwd`. */
  startFolder: string | null;
}

export interface GitStatus {
  branch: string | null;
  commit: string | null;
  ahead: number;
  behind: number;
  changes: number;
}

export interface LoadHistory {
  sessionId: string;
  cwd: string;
  /** How many messages one part may have. */
  limit?: number;
  /** Asks for the part before the one that began here. */
  before?: string;
  /** Where a rewound conversation goes on. */
  until?: string;
}

export interface RenameSession {
  sessionId: string;
  title: string;
}

export interface PinSession {
  sessionId: string;
  pinned: boolean;
}

export interface MarkUnread {
  sessionId: string;
  unread: boolean;
}

export interface SomeSessions {
  sessionIds: string[];
}

export interface StopSession {
  sessionId: string;
}

export interface SetMode {
  sessionId: string;
  mode: SessionMode;
}

export interface SetModel {
  sessionId: string;
  model: string;
}

export interface SetEffort {
  sessionId: string;
  effort: EffortLevel | null;
}

export type RespondPermission = PermissionReply & {
  sessionId: string;
  requestId: string;
};

/** One that is still getting its worktree has to stay where that is done. */
export const canMoveOut = (id: string) =>
  !runs.get(id)?.setup && (current.session().id !== id || current.session().saved || !!runs.get(id)?.turns.length);

const ARCHIVE_EVERY = 5 * 60_000;
// Gives a changed setting time to settle, and Tenhand time to start.
const ARCHIVE_AFTER = 5_000;

export const sessionFeature: Feature = {
  id: "session",
  activate(ctx) {
    const showPane = () => activePage.showWorkspace();
    // The page has the keyboard, which only the system can take from it.
    const focusMessage = async () => {
      await invoke("focus_preview", { id: null });
      composerFocus.request();
    };
    const viewing = () => (current.onPage() ? null : current.id());
    const onScreen = () => {
      const here = workspaceShown() ? current.visible() : [];
      return [...here, ...ownWindows.all().flatMap(({ sessionId, pane }) => (pane ? [] : sessionId))];
    };
    // One at a time, so a mark never lands after the look that clears it.
    let marking: Promise<unknown> = Promise.resolve();
    const unread = createUnread({
      onScreen,
      focused: () => document.hasFocus() || ownWindows.focused() !== null,
      working: (id) => runs.running(id) || isPaused(runs.get(id)) || !!nextWakeup(id),
      save(sessionId, unread) {
        marking = marking
          .then(() => invoke("mark_session_unread", { sessionId, unread }))
          .catch((error: unknown) => console.error("[session] could not mark a session", error));
        return marking;
      },
    });
    /** What only one window may do, such as sending what waits. */
    const work = () => {
      serveWindows(ctx, showPane);
      const unlisten = listen<ChannelEvent>("sidecar://event", (e) => ctx.events.emit("sidecar.event", e.payload));
      ctx.track(toDisposable(() => void unlisten.then((stop) => stop())));
      // In one batch, so a session that goes on with a waiting message never looks finished to the board.
      const follow = (event: ChannelEvent) =>
        batch(() => {
          const { type, payload } = event;
          const stopping = "sessionId" in payload && !!runs.get(payload.sessionId as string)?.stopping;
          const reread = type === "session.messagesRead" && queues.rereads(payload.sessionId, payload.messageIds);
          if (type === "session.message") noteBackup(payload.sessionId, payload.message);
          relayToWindows(event, reread);
          if (!reread) runs.handle(event);
          taskOutputs.handle(event);
          wakeups.handle(event);
          queues.handle(event, stopping);
          // The limit was raised while Claude worked, which a run only learns by starting again.
          if (type === "session.ended" && payload.reason === "limit" && !sessionSettings.atLimit(payload.sessionId)) {
            void resumeSession(payload.sessionId);
          }
          // Stop can overtake the start of a reply, and then found nothing to stop.
          if (type === "session.started" && stopping) void invoke("stop_session", { sessionId: payload.sessionId });
        });
      ctx.track(ctx.events.on("sidecar.event", ({ payload }) => follow(payload)));
      void loadQueues();
      const begun = () => drafts.unsavedIn(currentProject.folder())?.sessionId;
      current.findBegun(begun);
      const reopen = async () => {
        const last = lastSession.reopen();
        const { id } = current.session();
        if (!last) return;
        const sessions = await invoke<SessionSummary[]>("list_sessions");
        const there = last.ids.every((side) => sessions.some((one) => one.id === side && !one.archivedAt));
        const untouched = current.id() === id && !current.split() && !current.onPage() && !runs.get(id);
        if (there && untouched) current.restore(last.ids, last.active);
      };
      const reopened = reopen().catch((error: unknown) =>
        console.error("[session] could not open the last session", error),
      );
      void Promise.all([loadDrafts(), reopened]).then(() => {
        const { id, saved, start, onBranch, continueFrom, samePlace } = current.session();
        const plain = !saved && !start && !onBranch && !continueFrom && !samePlace;
        if (plain && !current.onPage() && !drafts.get(id) && !runs.get(id) && begun()) current.startNew();
      });
      void loadCutOff();
      announceClaudeReviews(ctx);
      ctx.registerStrip({ id: "session.closed", component: ClosedStrip });
      ctx.track(toDisposable(resumeAfterLimits()));
      ctx.track(toDisposable(wakeOnTime()));
      ctx.track(toDisposable(followLinked()));
      ctx.track(
        ctx.events.on("sidecar.event", ({ payload: event }) => {
          if (event.type === "sessions.requested") void answerSessions(event.payload);
        }),
      );
      ctx.track(ctx.events.on("session.deleted", () => void readLinks()));
      ctx.track(ctx.events.on("session.archived", () => void readLinks()));
      ctx.track(ctx.events.on("session.deleted", ({ payload }) => forgetWakeups(payload.sessionId)));
      ctx.track(ctx.events.on("session.archived", ({ payload }) => payload.sessionIds.forEach(forgetWakeups)));

      // Settled here rather than on the Review page, so a reply that ends while you're elsewhere still lands.
      const lastReply = new Map<string, string>();
      const settleComments = (sessionId: string, addressed: boolean) => {
        const replies = addressed ? parseReplies(lastReply.get(sessionId) ?? "") : [];
        lastReply.delete(sessionId);
        invoke("settle_review_comments", { sessionId, addressed, replies }).then(
          () => ctx.events.emit("review.commentsChanged", { sessionId }),
          () => {},
        );
      };
      ctx.track(
        ctx.events.on("sidecar.event", ({ payload: event }) => {
          if (event.type === "session.message") {
            const { sessionId, message } = event.payload;
            if (message.type === "result") {
              lastReply.set(sessionId, message.subtype === "success" ? message.result : "");
            } else if (!lastReply.has(sessionId)) lastReply.set(sessionId, "");
          } else if (event.type === "session.ended") {
            settleComments(event.payload.sessionId, event.payload.reason === "completed");
          } else if (event.type === "sidecar.exited") {
            for (const sessionId of [...lastReply.keys()]) settleComments(sessionId, false);
          }
        }),
      );

      ctx.track(ctx.events.on("sidecar.event", ({ payload }) => unread.handle(payload)));
      addEventListener("focus", unread.look);
      ctx.track(toDisposable(() => removeEventListener("focus", unread.look)));
      // Saved at once: a merge while Tenhand is closed has to come after the first start, not after each.
      archiveSettings.update({});
      const auto = createAutoArchive({
        settings: archiveSettings.value,
        update: archiveSettings.update,
        sessions: () => invoke<SessionSummary[]>("list_sessions"),
        pullsOf: sessionPulls.of,
        inUse: (id) =>
          runs.running(id) ||
          isPaused(runs.get(id)) ||
          runs.needsYou(id) ||
          !!nextWakeup(id) ||
          current.isOpen(id) ||
          ownWindows.all().some((window) => window.sessionId === id) ||
          !!drafts.get(id) ||
          queues.messages(id).length > 0 ||
          waitingFor(id).length > 0,
        archivable: (sessionIds) => invoke<string[]>("archivable_sessions", { sessionIds }),
        archive: async (sessionIds) => {
          const archived = await invoke<string[]>("archive_sessions", { sessionIds, byItself: true });
          ctx.events.emit("session.archived", { sessionIds: archived });
          return archived;
        },
        tell(archived, why) {
          if (!archiveSettings.value().tell) return;
          const [folder, ...others] = new Set(archived.map((session) => projectFolder(session.folder)));
          const reason = reasonText(why, archiveSettings.value().quietDays);
          ctx.events.emit("notifications.post", {
            sessionId: null,
            kind: "finished",
            title: archivedText(archived),
            body: folder && !others.length ? `${reason}, in ${baseName(folder)}` : reason,
            urgent: false,
            inboxOnly: true,
            open: {
              command: "session.showArchived",
              args: { folder: others.length ? null : folder, sessionIds: archived.map((session) => session.id) },
            },
            actions: [],
          });
        },
        now: Date.now,
      });
      ctx.registerStrip({ id: "session.quiet", component: () => QuietStrip({ auto }) });
      const archiveClock = setInterval(() => void auto.run(), ARCHIVE_EVERY);
      ctx.track(toDisposable(() => clearInterval(archiveClock)));
      createRoot((dispose) => {
        createEffect(queues.keepStranded);
        createEffect(
          on(createMemo(anySleeping), (waiting) => {
            invoke("set_loop_waiting", { waiting }).catch((error: unknown) => console.error("[wakeups]", error));
          }),
        );
        createEffect(
          on(
            createMemo(() => [...onScreen(), ownWindows.focused()].join()),
            unread.look,
          ),
        );
        createEffect(() => {
          const { afterMerge, quietDays } = archiveSettings.value();
          if (!afterMerge && !quietDays) return;
          const timer = setTimeout(() => void auto.run(), ARCHIVE_AFTER);
          onCleanup(() => clearTimeout(timer));
        });
        // Two sessions can be from different projects, and other panes would jump with each click.
        createEffect(() => {
          if (!current.split()) workspace.setScope(currentProject.all() ? "" : projectKey(currentProject.folder()));
        });
        createEffect(
          on(
            () => {
              const { id, saved } = current.session();
              return saved || runs.get(id)?.turns.length ? id : "";
            },
            lastSession.note,
            { defer: true },
          ),
        );
        createEffect(
          on(
            () => {
              const ids = current.sides().map(({ id, saved }) => (saved || runs.get(id)?.turns.length ? id : ""));
              return ids.length === 2 && ids.every(Boolean) ? `${ids.join()},${current.active()}` : "";
            },
            (split) => {
              const [left, right, active] = split.split(",");
              saveSplit(split ? { ids: [left, right], active: Number(active) } : null);
            },
            { defer: true },
          ),
        );
        ctx.track(toDisposable(dispose));
      });
    };
    if (ownWindow) {
      joinMain(ctx, ownWindow.sessionId);
      void loadWakeups();
      void readLinks();
      ctx.track(
        ctx.events.on("sidecar.event", ({ payload }) => {
          if (payload.type === "sessions.changed") void readLinks();
        }),
      );
    } else work();
    let recent: string[] = [];
    const statusNote = (id: string) => (runs.needsYou(id) ? " · waiting on you" : runs.running(id) ? " · running" : "");
    createRoot((dispose) => {
      createEffect(on(viewing, (sessionId) => ctx.events.emit("session.viewed", { sessionId }), { defer: true }));
      createEffect(on(viewing, (sessionId) => sessionId && (recent = noteViewed(recent, sessionId))));
      ctx.track(toDisposable(dispose));
    });

    ctx.registerCommand({
      id: "session.start",
      title: "Start a session",
      category: "Session",
      run: (args: StartSession) => {
        rememberStart(args);
        forgetClosed(args.sessionId);
        // Only where someone sees it, as each one uses tokens.
        const suggest = suggesting.value().on && !args.fixing && onScreen().includes(args.sessionId);
        return invoke("start_session", { request: { ...args, suggest } });
      },
    });
    ctx.registerCommand({
      id: "session.stop",
      title: "Stop the running reply",
      category: "Session",
      run: (args: StopSession) => invoke("stop_session", { ...args }),
    });
    ctx.registerCommand({
      id: "session.stopTask",
      title: "Stop a subagent or a background task",
      category: "Session",
      run: (args: { sessionId: string; taskId: string }) => {
        runs.stopTask(args.sessionId, args.taskId);
        return invoke("stop_task", { ...args });
      },
    });
    ctx.registerCommand({
      id: "session.setMode",
      title: "Switch the permission mode",
      category: "Session",
      run: (args: SetMode) => invoke("set_permission_mode", { ...args }),
    });
    ctx.registerCommand({
      id: "session.setModel",
      title: "Switch the model",
      category: "Session",
      run: (args: SetModel) => {
        rememberSettings(args.sessionId, { model: args.model });
        runs.setModel(args.sessionId, args.model);
        return invoke("set_model", { ...args });
      },
    });
    ctx.registerCommand({
      id: "session.setEffort",
      title: "Switch the effort level",
      category: "Session",
      run: (args: SetEffort) => {
        rememberSettings(args.sessionId, { effort: args.effort ?? undefined });
        return invoke("set_effort", { ...args });
      },
    });
    ctx.registerCommand({
      id: "session.usualCost",
      title: "Read what sessions in a folder cost",
      category: "Session",
      run: (args: { folder: string | null; sessionId: string }) =>
        invoke<[number, number] | null>("usual_cost", { ...args }),
    });
    ctx.registerCommand({
      id: "session.listModels",
      title: "List the models Claude Code offers",
      category: "Session",
      run: () => invoke("list_models"),
    });
    ctx.registerCommand({
      id: "session.respondPermission",
      title: "Answer a permission request",
      category: "Session",
      run: (args: RespondPermission) => invoke("respond_permission", { ...args }),
    });
    ctx.registerCommand({
      id: "session.chooseFolder",
      title: "Choose the working folder",
      category: "Session",
      run: ({ defaultPath, title }: { defaultPath?: string; title?: string } = {}) =>
        open({ directory: true, title: title ?? "Choose the folder Claude works in", defaultPath }),
    });
    ctx.registerCommand({
      id: "session.chooseFiles",
      title: "Choose files to attach",
      category: "Session",
      run: ({ defaultPath }: { defaultPath?: string } = {}) =>
        open({ multiple: true, title: "Attach images or files", defaultPath }),
    });
    ctx.registerCommand({
      id: "session.foldersExist",
      title: "Check which folders exist",
      category: "Session",
      run: ({ paths }: { paths: string[] }) => invoke<boolean[]>("folders_exist", { paths }),
    });
    ctx.registerCommand({
      id: "session.revealFolder",
      title: "Show the working folder in File Explorer",
      category: "Session",
      run: ({ path }: { path: string }) => revealItemInDir(path),
    });
    ctx.registerCommand({
      id: "sidecar.restart",
      title: "Restart the Claude Code connection",
      category: "Session",
      palette: true,
      icon: RestartIcon,
      run: () => invoke("restart_sidecar"),
    });
    ctx.registerCommand({
      id: "sidecar.status",
      title: "Check the Claude Code connection",
      category: "Session",
      run: () => invoke<string>("sidecar_status"),
    });
    ctx.registerCommand({
      id: "session.list",
      title: "List saved sessions",
      category: "Session",
      run: () => invoke<SessionSummary[]>("list_sessions"),
    });
    ctx.registerCommand({
      id: "session.search",
      title: "Search sessions",
      category: "Session",
      run: ({ query }: { query: string }) => invoke<SearchHit[]>("search_sessions", { query }),
    });
    ctx.registerCommand({
      id: "project.gitStatus",
      title: "Read a project's git branch and changes",
      category: "Project",
      run: ({ path }: { path: string }) => invoke<GitStatus | null>("git_status", { path }),
    });
    ctx.registerCommand({
      id: "project.listBranches",
      title: "List a project's branches",
      category: "Project",
      run: ({ repo }: { repo: string }) => invoke<Branches>("list_branches", { repo }),
    });
    ctx.registerCommand({
      id: "project.createWorktree",
      title: "Create a worktree on a new branch",
      category: "Project",
      run: (args: { repo: string; branch: string; startFrom: string }) => invoke<Worktree>("create_worktree", args),
    });
    ctx.registerCommand({
      id: "project.checkoutWorktree",
      title: "Check out an existing branch in a worktree",
      category: "Project",
      run: (args: { repo: string; branch: string }) => invoke<Worktree>("checkout_worktree", args),
    });
    ctx.registerCommand({
      id: "project.readSetupScript",
      title: "Read a project's worktree setup script",
      category: "Project",
      run: ({ repo }: { repo: string }) => invoke<string | null>("read_setup_script", { repo }),
    });
    ctx.registerCommand({
      id: "project.editSetupScript",
      title: "Edit a project's worktree setup script",
      category: "Project",
      run: ({ repo }: { repo: string }) => invoke("edit_setup_script", { repo }),
    });
    ctx.registerCommand({
      id: "project.copyEnvFiles",
      title: "Copy a project's .env files into a worktree",
      category: "Project",
      run: (args: { repo: string; worktree: string }) => invoke<string[]>("copy_env_files", args),
    });
    ctx.registerCommand({
      id: "project.runSetup",
      title: "Run a project's setup script in a worktree",
      category: "Project",
      run: (args: {
        id: string;
        repo: string;
        worktree: string;
        port: number | null;
        minutes: number;
        onOutput: Channel<string>;
      }) => invoke<CommandEnd>("run_setup", args),
    });
    ctx.registerCommand({
      id: "project.stopSetup",
      title: "Stop a worktree's setup script",
      category: "Project",
      run: ({ id }: { id: string }) => invoke("stop_command", { id }),
    });
    ctx.registerCommand({
      id: "session.saveWorktree",
      title: "Save a session that is getting its worktree ready",
      category: "Session",
      run: (request: SaveWorktreeSession) => invoke("save_worktree_session", { request }),
    });
    ctx.registerCommand({
      id: "project.allocatePort",
      title: "Pick a free port for a worktree",
      category: "Project",
      run: () => invoke<AllocatedPort>("allocate_port"),
    });
    ctx.registerCommand({
      id: "project.portRange",
      title: "Read the worktree port range",
      category: "Project",
      run: () => invoke<PortRange>("port_range"),
    });
    ctx.registerCommand({
      id: "project.worktreeStatus",
      title: "Read how far a worktree is from its base",
      category: "Project",
      run: (args: { path: string; base: string; branch: string | null }) =>
        invoke<WorktreeStatus | null>("worktree_status", args),
    });
    ctx.registerCommand({
      id: "project.keepWorktree",
      title: "Keep a worktree out of clean-ups",
      category: "Project",
      run: (args: { repo: string; path: string; keep: boolean }) => invoke("keep_worktree", args),
    });
    ctx.registerCommand({
      id: "project.openTerminal",
      title: "Open a terminal in a folder",
      category: "Project",
      run: ({ path }: { path: string }) => invoke("open_terminal", { path }),
    });
    ctx.registerCommand({
      id: "project.listWorktrees",
      title: "List a project's worktrees",
      category: "Project",
      run: ({ repo }: { repo: string }) => invoke<ListedWorktree[]>("list_worktrees", { repo }),
    });
    ctx.registerCommand({
      id: "project.countWorktrees",
      title: "Count a project's worktrees",
      category: "Project",
      run: ({ repo }: { repo: string }) => invoke<number>("count_worktrees", { repo }),
    });
    ctx.registerCommand({
      id: "project.folderSize",
      title: "Measure a folder",
      category: "Project",
      run: ({ path }: { path: string }) => invoke<number>("folder_size", { path }),
    });
    ctx.registerCommand({
      id: "project.removeWorktree",
      title: "Remove a worktree",
      category: "Project",
      run: (args: { repo: string; path: string; force: boolean }) => invoke("remove_worktree", args),
    });
    ctx.registerCommand({
      id: "project.showWorktrees",
      title: "Show worktrees",
      category: "Project",
      keybinding: "Ctrl+Shift+W",
      palette: true,
      enabled: () => !!currentProject.folder(),
      run: (args?: { path?: string }) => {
        const path = args?.path || currentProject.folder();
        if (!path) return;
        current.showWorktrees(path);
        currentProject.set(path);
        showPane();
      },
    });
    ctx.registerCommand({
      id: "project.showRunning",
      title: "Show what's running now",
      description: "In every project",
      category: "Project",
      palette: true,
      run: (args?: { path?: string }) => {
        if (args?.path) {
          currentProject.setAll(false);
          currentProject.set(args.path);
        }
        current.showRunning(args?.path || runningScope.get());
        showPane();
      },
    });
    ctx.registerCommand({
      id: "project.showSettings",
      title: "Project settings",
      description: "What new sessions and cards start with, and variables",
      category: "Project",
      palette: true,
      enabled: () => !!currentProject.folder(),
      run: (args?: { path?: string }) => {
        const path = args?.path || currentProject.folder();
        if (!path) return;
        current.showSettings(path);
        currentProject.set(path);
        showPane();
      },
    });
    ctx.registerCommand({
      id: "project.changedFiles",
      title: "List the files a worktree changed",
      category: "Project",
      run: (args: { path: string; base: string | null; branch: string | null }) =>
        invoke<Changes>("changed_files", args),
    });
    ctx.registerCommand({
      id: "project.changedRepositories",
      title: "Find the git projects among some folders",
      category: "Project",
      run: (args: { places: { path: string; base: string | null; branch: string | null }[] }) =>
        invoke<Repository[]>("changed_repositories", args),
    });
    ctx.registerCommand({
      id: "project.fileVersions",
      title: "Read a changed file before and after",
      category: "Project",
      run: (args: { path: string; commit: string; file: string; oldFile: string | null; status: FileStatus }) =>
        invoke<FileVersions>("file_versions", args),
    });
    ctx.registerCommand({
      id: "project.comparedPicture",
      title: "Read a picture at a commit, a checkpoint or as it is now",
      category: "Project",
      run: (args: { path: string; file: string; commit?: string; checkpoint?: string }) =>
        invoke<ArrayBuffer>("read_compared_picture", args),
    });
    registerClaudeReview(ctx);
    ctx.registerCommand({
      id: "review.listComments",
      title: "List a session's review comments",
      category: "Session",
      run: ({ sessionId }: { sessionId: string }) => invoke<ReviewComment[]>("list_review_comments", { sessionId }),
    });
    ctx.registerCommand({
      id: "review.addComment",
      title: "Comment on a line",
      category: "Session",
      run: (comment: NewComment) => invoke<ReviewComment>("add_review_comment", { comment }),
    });
    ctx.registerCommand({
      id: "review.editComment",
      title: "Edit a review comment",
      category: "Session",
      run: (args: { id: number; body: string }) => invoke("edit_review_comment", args),
    });
    ctx.registerCommand({
      id: "session.checkpoints",
      title: "List a session's checkpoints",
      category: "Session",
      run: (args: { sessionId: string; path: string }) => invoke<Checkpoints>("list_checkpoints", args),
    });
    ctx.registerCommand({
      id: "session.checkpointChanges",
      title: "List the files a rewind would put back",
      category: "Session",
      run: (args: { path: string; checkpoint: string }) => invoke<GoingBack[]>("checkpoint_changes", args),
    });
    ctx.registerCommand({
      id: "session.compareCheckpoints",
      title: "List the files that changed between two checkpoints",
      category: "Session",
      run: (args: { path: string; from: string; to?: string }) => invoke<Changes>("compare_checkpoints", args),
    });
    ctx.registerCommand({
      id: "session.checkpointVersions",
      title: "Read a file at two checkpoints",
      category: "Session",
      run: (args: {
        path: string;
        from: string;
        to?: string;
        file: string;
        oldFile: string | null;
        status: FileStatus;
      }) => invoke<FileVersions>("checkpoint_versions", args),
    });
    ctx.registerCommand({
      id: "session.rewindCode",
      title: "Put a session's files back to a checkpoint",
      category: "Session",
      run: (args: { sessionId: string; path: string; checkpoint: string; label: string }) =>
        invoke<string>("rewind_code", args),
    });
    ctx.registerCommand({
      id: "session.rewindConversation",
      title: "Continue a session's conversation from an earlier point",
      category: "Session",
      run: (args: { sessionId: string; resumeAt: string | null }) => invoke("rewind_conversation", args),
    });
    ctx.registerCommand({
      id: "project.checkMerge",
      title: "Check whether a worktree can merge into main",
      category: "Project",
      run: ({ path }: { path: string }) => invoke<MergeCheck>("check_merge", { path }),
    });
    ctx.registerCommand({
      id: "project.merge",
      title: "Merge a worktree's branch into main",
      category: "Project",
      run: ({ path }: { path: string }) => invoke<Merged>("merge_worktree", { path }),
    });
    ctx.registerCommand({
      id: "project.undoMerge",
      title: "Undo a merge into main",
      category: "Project",
      run: ({ merged }: { merged: Merged }) => invoke<void>("undo_merge", { merged }),
    });
    ctx.registerCommand({
      id: "project.uncommittedFiles",
      title: "List the files a commit could include",
      category: "Project",
      run: (args: { path: string; sessionId?: string }) => invoke<Uncommitted>("uncommitted_files", args),
    });
    ctx.registerCommand({
      id: "project.draftCommitMessage",
      title: "Ask Claude to draft a commit message",
      category: "Project",
      run: ({ path, files, parts }: { path: string; files: string[]; parts?: PickedParts[] }) =>
        draftCommitMessage(ctx.events, path, files, parts ?? []),
    });
    ctx.registerCommand({
      id: "project.uncommittedParts",
      title: "List the changes in a file that can be committed one by one",
      category: "Project",
      run: (args: { path: string; file: string }) => invoke<FileParts | null>("uncommitted_parts", args),
    });
    ctx.registerCommand({
      id: "project.commit",
      title: "Commit the chosen files",
      category: "Project",
      run: (args: { path: string; files: string[]; parts?: PickedParts[]; message: string; amend?: string }) =>
        invoke<CommitOutcome>("commit_changes", { ...args, parts: args.parts ?? [] }),
    });
    ctx.registerCommand({
      id: "project.undoCommit",
      title: "Undo the last commit and keep its changes",
      category: "Project",
      run: (args: { path: string; sha: string; before?: string }) => invoke<void>("undo_commit", args),
    });
    ctx.registerCommand({
      id: "project.lastCommit",
      title: "Read the last commit",
      category: "Project",
      run: (args: { path: string }) => invoke<LastCommit | null>("last_commit", args),
    });
    ctx.registerCommand({
      id: "project.discardFiles",
      title: "Put files back as they are in the last commit",
      category: "Project",
      run: (args: { sessionId: string; path: string; files?: string[]; label: string }) =>
        invoke<Discarded>("discard_files", args),
    });
    ctx.registerCommand({
      id: "project.discardLines",
      title: "Put one change back as it is in the last commit",
      category: "Project",
      run: (args: { sessionId: string; path: string; file: string; shown: string; lines: Lines; label: string }) =>
        invoke<Discarded>("discard_lines", args),
    });
    ctx.registerCommand({
      id: "project.undoDiscard",
      title: "Bring back what was just discarded",
      category: "Project",
      run: (args: { path: string; discarded: Discarded }) => invoke<void>("undo_discard", args),
    });
    ctx.registerCommand({
      id: "project.uncommittedLines",
      title: "Find where a file differs from the last commit",
      category: "Project",
      run: (args: { path: string; file: string }) => invoke<Lines[]>("uncommitted_lines", args),
    });
    ctx.registerCommand({
      id: "review.sendComments",
      title: "Mark review comments as sent to the agent",
      category: "Session",
      run: ({ ids }: { ids: number[] }) => invoke("send_review_comments", { ids }),
    });
    ctx.registerCommand({
      id: "review.settleComments",
      title: "Put review comments back to unsent",
      category: "Session",
      run: ({ sessionId }: { sessionId: string }) =>
        invoke("settle_review_comments", { sessionId, addressed: false, replies: [] }),
    });
    ctx.registerCommand({
      id: "review.deleteComment",
      title: "Delete a review comment",
      category: "Session",
      run: ({ id }: { id: number }) => invoke("delete_review_comment", { id }),
    });
    ctx.registerCommand({
      id: "session.draft",
      title: "Put text in the message box",
      category: "Session",
      run: ({ text, inline }: { text: string; inline?: boolean }) => {
        composerDraft.request(text, inline);
        showPane();
      },
    });
    ctx.registerCommand({
      id: "session.attachLines",
      title: "Put lines from a terminal in the message box",
      category: "Session",
      run: (lines: TerminalLines) => {
        composerLines.add(lines);
        showPane();
      },
    });
    ctx.registerCommand({
      id: "session.attachParts",
      title: "Put parts of the previewed page in the message box",
      category: "Session",
      run: (parts: PageParts) => {
        composerParts.add(parts);
        showPane();
        return focusMessage();
      },
    });
    ctx.registerCommand({
      id: "session.focusMessage",
      title: "Go to the message box",
      category: "Session",
      run: focusMessage,
    });
    ctx.registerCommand({
      id: "session.startInWorktree",
      title: "Start a session in a new worktree without opening it",
      category: "Session",
      run: (start: StartInWorktree) => startInWorktree(start),
    });
    ctx.registerCommand({
      id: "session.startInFolder",
      title: "Start a session in the project's folder without opening it",
      category: "Session",
      run: (start: StartInFolder) => startInFolder(start),
    });
    ctx.registerCommand({
      id: "session.onBranch",
      title: "Start a session on an existing branch",
      category: "Session",
      run: (on: OnBranch) => {
        current.startOnBranch(on);
        showPane();
      },
    });
    ctx.registerOverlay({ id: "session.linkCard", component: LinkCard });
    ctx.registerOverlay({ id: "session.fileLinks", component: FileLinks });
    ctx.registerOverlay({ id: "session.diagram", component: DiagramViewer });
    ctx.registerOverlay({ id: "session.export", component: ExportDialog });
    ctx.registerOverlay({ id: "session.handOff", component: HandoffDialog });
    ctx.registerCommand({
      id: "session.handOff",
      title: "Go on in a fresh session",
      category: "Session",
      run(handoff: StartHandoff) {
        onceTakenOver(handoff);
        current.startInSamePlace(handoff.place, handoff.start);
        handedOff.note(handoff.from, handoff.start.id);
        showPane();
      },
    });
    ctx.registerCommand({
      id: "session.export",
      title: "Export this session",
      description: "As a web page or Markdown",
      category: "Session",
      palette: true,
      async run(of?: Exporting) {
        const sessionId = of?.sessionId ?? viewing();
        if (!sessionId) return;
        const named = async () => {
          const sessions = await executeCommand<SessionSummary[]>("session.list").catch(() => []);
          const session = sessions.find(({ id }) => id === sessionId);
          return session ? sessionTitle(session) : "Session";
        };
        setExporting({ sessionId, title: of?.title ?? (await named()) });
      },
    });
    ctx.registerCommand({
      id: "session.showFile",
      title: "Show a file beside the chat",
      category: "Session",
      run: (file: ShownFile) => {
        shownFiles.show(current.id(), file);
        showPane();
        workspace.open("file", workspace.isOpen("diff") ? { tabWith: "diff" } : undefined);
      },
    });
    const findFile = (what: LookFor) => {
      showPane();
      workspace.open("file", workspace.isOpen("diff") ? { tabWith: "diff" } : undefined);
      fileSearch.request(what);
    };
    ctx.registerCommand({
      id: "session.goToFile",
      title: "Go to a file",
      description: "Browse this session's files",
      category: "Session",
      keybinding: "Ctrl+E",
      palette: true,
      icon: OneFileIcon,
      enabled: () => !!viewing(),
      run: () => findFile("name"),
    });
    ctx.registerCommand({
      id: "session.findInFiles",
      title: "Find text in files",
      category: "Session",
      keybinding: "Ctrl+Shift+F",
      palette: true,
      icon: SearchIcon,
      enabled: () => !!viewing(),
      run: () => findFile("text"),
    });
    ctx.registerCommand({
      id: "session.readTaskOutput",
      title: "Read a background task's output",
      category: "Session",
      run: (args: ReadTaskOutput) => invoke("read_task_output", { ...args }),
    });
    ctx.registerCommand({
      id: "session.showSubagent",
      title: "Follow a subagent beside the chat",
      category: "Session",
      run: ({ toolId }: { toolId: string }) => {
        shownSubagents.show(current.id(), toolId);
        showPane();
        const beside = ["output", "diff", "file"].find((pane) => workspace.isOpen(pane));
        workspace.open("subagent", beside ? { tabWith: beside } : undefined);
      },
    });
    ctx.registerCommand({
      id: "session.showOutput",
      title: "Show a step's output beside the chat",
      category: "Session",
      run: (output: ShownOutput) => {
        shownOutputs.show(current.id(), output);
        showPane();
        const beside = ["diff", "file"].find((pane) => workspace.isOpen(pane));
        workspace.open("output", beside ? { tabWith: beside } : undefined);
      },
    });
    ctx.registerCommand({
      id: "session.review",
      title: "Review changes",
      category: "Session",
      palette: true,
      enabled: () => !!viewing(),
      run: (args?: { sessionId?: string; path?: string }) => {
        const sessionId = args?.sessionId ?? viewing();
        if (!sessionId) return;
        if (args?.path) diffFocus.request(args.path);
        if (sessionId !== current.id() || current.onPage()) current.open(sessionId);
        showPane();
        workspace.open("diff", workspace.isOpen("file") ? { tabWith: "file" } : undefined);
      },
    });
    ctx.registerCommand({
      id: "project.openHome",
      title: "Open a project's home",
      category: "Project",
      run: ({ path }: { path: string }) => {
        current.showHome(path);
        currentProject.set(path);
        showPane();
      },
    });
    ctx.registerCommand({
      id: "project.switch",
      title: "Switch project",
      category: "Project",
      palette: true,
      icon: ProjectIcon,
      options: async () => {
        const sessions = await executeCommand<SessionSummary[]>("session.list");
        const selected = currentProject.all() ? null : projectKey(currentProject.folder());
        return switcherProjects(sessions, currentProject.folder()).map((project) => ({
          label: project.name,
          detail: project.parent ?? undefined,
          current: project.key === selected,
          args: { path: project.path ?? "" } satisfies ProjectChoice,
        }));
      },
      run: (choice: ProjectChoice) => {
        if ("all" in choice) {
          if (current.running()) current.showRunning(ALL_PROJECTS);
          return currentProject.setAll(true);
        }
        currentProject.setAll(false);
        currentProject.set(choice.path);
        if (current.worktrees() && choice.path) return current.showWorktrees(choice.path);
        if (current.running() && choice.path) return current.showRunning(choice.path);
        if (!current.onPage()) return;
        if (choice.path) return executeCommand("project.openHome", { path: choice.path });
        current.startNew();
      },
    });
    ctx.registerCommand({
      id: "project.remove",
      title: "Remove a project from Tenhand",
      category: "Project",
      run: ({ path }: { path: string }) => invoke("remove_project", { path }),
    });
    ctx.registerCommand({
      id: "session.new",
      title: "New session",
      category: "Session",
      keybinding: "Ctrl+N",
      palette: true,
      icon: PlusIcon,
      run: () => {
        current.startNew();
        showPane();
      },
    });
    ctx.registerCommand({
      id: "session.begin",
      title: "Start a new session with a message",
      category: "Session",
      run: ({ prompt }: { prompt: string }) => {
        const sessionId = crypto.randomUUID();
        current.startNew({ id: sessionId, prompt });
        showPane();
        return { sessionId };
      },
    });
    ctx.registerCommand({
      id: "session.switch",
      title: "Switch session",
      description: "Hold Ctrl to keep the list open",
      category: "Session",
      keybinding: "Ctrl+Tab",
      holdToPick: true,
      palette: true,
      icon: SwitchIcon,
      options: async () => {
        const sessions = await executeCommand<SessionSummary[]>("session.list");
        const listed = sessions.filter((session) => !session.archivedAt);
        return switchOrder(listed, recent, viewing()).map((session) => ({
          label: sessionTitle(session),
          detail: sessionPlace(session) + statusNote(session.id),
          args: session.id,
        }));
      },
      run: (sessionId: string) => executeCommand("session.show", { sessionId }),
    });
    ctx.registerCommand({
      id: "session.viewing",
      title: "Which session is on screen",
      category: "Session",
      run: () => viewing(),
    });
    ctx.registerCommand({
      id: "session.show",
      title: "Show a saved session",
      category: "Session",
      run: ({ sessionId }: { sessionId: string }) => {
        current.open(sessionId);
        showPane();
      },
    });
    ctx.registerCommand({
      id: "session.isVisible",
      title: "Whether a session's chat can be seen",
      category: "Session",
      run: ({ sessionId }: { sessionId: string }) => onScreen().includes(sessionId),
    });
    ctx.registerCommand({
      id: "session.showBeside",
      title: "Open in split",
      description: "Put another session next to this one",
      category: "Session",
      palette: true,
      icon: SplitIcon,
      options: async () => {
        const sessions = await executeCommand<SessionSummary[]>("session.list");
        const listed = sessions.filter((session) => !session.archivedAt && !current.isOpen(session.id));
        return switchOrder(listed, recent, viewing()).map((session) => ({
          label: sessionTitle(session),
          detail: sessionPlace(session) + statusNote(session.id),
          args: { sessionId: session.id },
        }));
      },
      run: ({ sessionId, side }: { sessionId: string; side?: Side }) => {
        current.openBeside(sessionId, side);
        showPane();
      },
    });
    ctx.registerCommand({
      id: "session.openWindow",
      title: "Open in its own window",
      description: "Move this session out of the main window",
      category: "Session",
      palette: true,
      icon: WindowIcon,
      enabled: () => !!viewing() && canMoveOut(current.id()),
      async run(what: { sessionId?: string; pane?: string; at?: [number, number] } = {}) {
        const sessionId = what.sessionId ?? viewing();
        const pane = what.pane ?? null;
        if (!sessionId || ownWindows.focus(sessionId, pane)) return;
        const sessions = await executeCommand<SessionSummary[]>("session.list");
        const session = sessions.find(({ id }) => id === sessionId);
        if (!session || !canMoveOut(sessionId)) return;
        const title = sessionTitle(session);
        const shown = pane && panes.get(pane)?.title;
        const opening = ownWindows.open({ sessionId, pane }, shown ? `${shown} · ${title}` : title, what.at);
        if (pane) workspace.close(pane);
        else if (current.isOpen(sessionId)) {
          if (current.split()) current.closeSide(sessionId);
          else current.startNew();
        }
        await opening;
      },
    });
    ctx.registerCommand({
      id: "session.inMain",
      title: "Change what the main window shows",
      category: "Session",
      run(change: { method: string; args: unknown[] }) {
        changeView(change);
        showPane();
      },
    });
    ctx.registerCommand({
      id: "session.resume",
      title: "Go on with a stopped reply",
      category: "Session",
      run: ({ sessionId, changes }: { sessionId: string; changes: Partial<StartSession> }) =>
        resumeSession(sessionId, changes),
    });
    ctx.registerCommand({
      id: "session.wakeNow",
      title: "Wake a sleeping loop",
      category: "Session",
      run: ({ sessionId }: { sessionId: string }) => wakeups.wakeNow(sessionId),
    });
    ctx.registerCommand({
      id: "session.dropWaiting",
      title: "Don't start the sessions that wait",
      category: "Session",
      run: ({ sessionId }: { sessionId: string }) => dropWaiting(sessionId),
    });
    ctx.registerCommand({
      id: "session.reportsBack",
      title: "Whether the session that started one hears how it went",
      category: "Session",
      run: ({ sessionId }: { sessionId: string }) => reportsBack(sessionId),
    });
    ctx.registerCommand({
      id: "session.stopLoop",
      title: "Stop a loop",
      category: "Session",
      run: async ({ sessionId }: { sessionId: string }) => void (await stopSession(sessionId)),
    });
    ctx.registerCommand({
      id: "session.sendTurn",
      title: "Send a message to a session that isn't running",
      category: "Session",
      run: (turn: { sessionId: string; prompt: string; attachments: Attachment[]; changes: Partial<StartSession> }) =>
        sendTurn(turn.sessionId, turn.prompt, turn.attachments, turn.changes),
    });
    ctx.registerCommand({
      id: "session.closeSide",
      title: "Close this side",
      description: "Claude goes on working in it",
      category: "Session",
      keybinding: "Ctrl+W",
      palette: true,
      enabled: () => current.split() && !!viewing(),
      run: ({ sessionId }: { sessionId?: string } = {}) => {
        current.closeSide(sessionId ?? current.id());
        composerFocus.request();
      },
    });
    ctx.registerCommand({
      id: "session.nextPane",
      title: "Next side or pane",
      category: "Session",
      keybinding: "F6",
      run: () => focusNextPane(1),
    });
    ctx.registerCommand({
      id: "session.previousPane",
      title: "Previous side or pane",
      category: "Session",
      keybinding: "Shift+F6",
      run: () => focusNextPane(-1),
    });
    ctx.registerCommand({
      id: "session.open",
      title: "Read how a saved session was set up",
      category: "Session",
      async run({ sessionId }: { sessionId: string }) {
        const opened = await invoke<OpenedSession>("open_session", { sessionId });
        sessionSettings.load(sessionId, opened.options);
        return opened;
      },
    });
    ctx.registerCommand({
      id: "session.place",
      title: "Read where the session on screen works",
      category: "Session",
      async run(): Promise<SessionPlace | null> {
        const sessionId = viewing();
        if (!sessionId) return null;
        if (current.session().saved) {
          const opened = await invoke<OpenedSession>("open_session", { sessionId });
          return { sessionId, cwd: opened.cwd, branch: opened.worktreeBranch, port: opened.port };
        }
        const cwd = runs.get(sessionId)?.workingIn || currentProject.folder() || null;
        return { sessionId, cwd, branch: null, port: null };
      },
    });
    ctx.registerCommand({
      id: "session.loadHistory",
      title: "Load a saved session's messages",
      category: "Session",
      run: (args: LoadHistory) => invoke("load_history", { ...args }),
    });
    ctx.registerCommand({
      id: "session.rename",
      title: "Rename a session",
      category: "Session",
      run: (args: RenameSession) => invoke("rename_session", { ...args }),
    });
    ctx.registerCommand({
      id: "session.pin",
      title: "Pin or unpin a session",
      category: "Session",
      run: (args: PinSession) => invoke("pin_session", { ...args }),
    });
    ctx.registerCommand({
      id: "session.markUnread",
      title: "Mark a session as unread or read",
      category: "Session",
      run: ({ sessionId, unread: mark }: MarkUnread) => unread.mark(sessionId, mark),
    });
    ctx.registerCommand({
      id: "session.setGroup",
      title: "Move sessions to a group",
      category: "Session",
      run: ({ sessionIds, group }: SomeSessions & { group: string | null }) =>
        invoke("set_session_group", { sessionIds, group }),
    });
    ctx.registerCommand({
      id: "session.archive",
      title: "Archive sessions",
      category: "Session",
      async run({ sessionIds }: SomeSessions) {
        const archived = await invoke<string[]>("archive_sessions", {
          sessionIds: sessionIds.filter((id) => !runs.running(id)),
          byItself: false,
        });
        archived.forEach(ownWindows.closeSession);
        ctx.events.emit("session.archived", { sessionIds: archived });
        return archived;
      },
    });
    ctx.registerCommand({
      id: "session.unarchive",
      title: "Bring archived sessions back",
      category: "Session",
      run: ({ sessionIds }: SomeSessions) => invoke("unarchive_sessions", { sessionIds }),
    });
    ctx.registerCommand({
      id: "session.showArchived",
      title: "Show archived sessions",
      category: "Session",
      run: ({ folder, sessionIds }: { folder: string | null; sessionIds?: string[] }) => {
        batch(() => {
          currentProject.setAll(!folder);
          if (folder) currentProject.set(folder);
          archiveView.set(true);
          selection.set(sessionIds ?? []);
        });
        showPane();
        sidebarShown.set(true);
      },
    });
    const deleteSession = async (session: SessionSummary) => {
      if (runs.running(session.id)) throw new Error("Wait for the reply to finish.");
      ownWindows.closeSession(session.id);
      if (current.split()) current.closeSide(session.id);
      else if (session.id === current.id()) current.startNew();
      await invoke("delete_session", { sessionId: session.id });
      runs.forget(session.id);
      queues.forget(session.id);
      forgetClosed(session.id);
      ctx.events.emit("session.deleted", { sessionId: session.id });
    };
    ctx.registerCommand({
      id: "session.deleteConfirmed",
      title: "Delete a session that was asked about already",
      category: "Session",
      run: ({ session }: { session: SessionSummary }) => deleteSession(session),
    });
    ctx.registerCommand({
      id: "session.delete",
      title: "Delete a session",
      category: "Session",
      run: async ({ session }: { session: SessionSummary }) => {
        if (runs.running(session.id)) throw new Error("Wait for the reply to finish.");
        const sure = await askConfirm({
          title: `Delete “${sessionTitle(session)}”?`,
          body: deleteWarning(session),
          action: "Delete session",
          danger: true,
        });
        if (!sure) return false;
        await deleteSession(session);
        return true;
      },
    });
    ctx.registerPane({
      id: "chat",
      title: "Chat",
      icon: ChatIcon,
      component: CurrentSession,
      place: "center",
      closable: false,
      opensByDefault: true,
      stripEnd: ViewBar,
    });
    ctx.registerPane({ id: "diff", title: "Diff", icon: DiffIcon, component: DiffPane, place: "right", movable: true });
    ctx.registerPane({ id: "file", title: "File", icon: FileIcon, component: FilePane, place: "right", movable: true });
    ctx.registerPane({ id: "details", title: "Details", icon: DetailsIcon, component: DetailsPane, place: "right" });
    ctx.registerPane({
      id: "output",
      title: "Output",
      icon: TerminalIcon,
      component: OutputPane,
      place: "right",
      movable: true,
    });
    ctx.registerPane({
      id: "subagent",
      title: "Subagent",
      icon: SubagentIcon,
      component: SubagentPane,
      place: "right",
      movable: true,
    });
    ctx.registerSidebarSection({ id: "sessions", title: "Sessions", component: SessionList });
    const toggleList = () => {
      if (activePage.get() === null) return sidebarShown.toggle();
      showPane();
      sidebarShown.set(true);
    };
    ctx.registerCommand({
      id: "session.toggleList",
      title: "Show or hide sessions",
      category: "General",
      keybinding: "Ctrl+B",
      palette: true,
      icon: SessionsIcon,
      run: toggleList,
    });
    ctx.registerCommand({
      id: "session.filter",
      title: "Filter and sort sessions",
      category: "Session",
      keybinding: "Ctrl+Shift+L",
      palette: true,
      icon: SlidersIcon,
      run: () => {
        if (activePage.get() !== null) showPane();
        sidebarShown.set(true);
        queueMicrotask(() => document.querySelector<HTMLButtonElement>(".session-filter")?.click());
      },
    });
    ctx.registerActivityBarItem({
      id: "sessions",
      title: "Sessions",
      icon: SessionsIcon,
      command: "session.toggleList",
      active: () => sidebarShown.get() && activePage.get() === null,
      badge: () => {
        const waiting = runs.waiting();
        return waiting ? `${waiting} waiting on you` : null;
      },
      run: toggleList,
    });
    const fixed = [
      { id: "composer.send", title: "Send the message", category: "Message box", bindings: ["Enter"] },
      {
        id: "composer.hold",
        title: "Hold the message until Claude finishes",
        category: "Message box",
        bindings: ["Alt+Enter"],
      },
      {
        id: "composer.sendNow",
        title: "Stop Claude and send the message now",
        category: "Message box",
        bindings: ["Ctrl+Enter"],
      },
      { id: "composer.newLine", title: "New line", category: "Message box", bindings: ["Shift+Enter"] },
      { id: "project.switcher", title: "Open the project switcher", category: "Project", bindings: ["Ctrl+P"] },
      { id: "project.all", title: "Show all projects", category: "Project", bindings: ["Ctrl+0"] },
      {
        id: "project.byNumber",
        title: "Go to a project by number",
        category: "Project",
        bindings: Array.from({ length: 9 }, (_, i) => `Ctrl+${i + 1}`),
      },
    ];
    for (const shortcut of fixed) {
      ctx.track(fixedShortcuts.register({ ...shortcut, unlisted: shortcut.category === "Project" }));
    }
  },
};
