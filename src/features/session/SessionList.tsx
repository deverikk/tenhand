import { createEffect, createMemo, createResource, createSignal, For, Match, onCleanup, Show, Switch } from "solid-js";
import { addedItems, events, executeCommand, ownWindows, shortcutOf } from "../../core";
import { Busy, createLoadPhase, LoadNote, Skeleton, type LoadPhase } from "../../ui/Loading";
import { createEntrances } from "../../ui/motion";
import { ClockIcon } from "../../ui/ClockIcon";
import { Spinner } from "../../ui/Spinner";
import { driving } from "../preview/driving";
import { commandRuns } from "../runCommands";
import { TerminalIcon } from "../terminal/icons";
import { FolderIcon, WindowIcon } from "../../ui/commandIcons";
import { AddPull } from "./AddPull";
import { PullMark } from "./PullMark";
import { known, pullGroups, pullsIn, spokenMark, type SessionPull } from "./pullMarks";
import { sessionPulls } from "./sessionPulls";
import { waitNote } from "./waits";
import { nextWakeup, sleeping } from "./wakeupStore";
import { resetText } from "../usage/limits";
import { archivedOn, archivedText } from "./archive";
import { ARCHIVE_PATH, ArchiveIcon } from "./ArchiveIcon";
import { archiveView } from "./archiveView";
import { collapsed } from "./collapsed";
import { drafts } from "./drafts";
import { current, type Side } from "./current";
import { GroupPicker } from "./GroupPicker";
import { groupList, groupMark, groupsOf, namedLike, tidyName } from "./sessionGroups";
import { sessionDrag } from "./sessionDrag";
import { currentProject } from "./folderState";
import { FilterMenu } from "./FilterMenu";
import { keepUnchanged, sessionPlace, sessionTitle, type SessionSummary } from "./history";
import { listView } from "./listView";
import { ProjectSwitcher, ProjectTile, type ProjectChoice } from "./ProjectSwitcher";
import { isPaused, runs } from "./runs";
import { stopSession } from "./stopSession";
import {
  groupProjects,
  projectFor,
  projectKey,
  projectsByName,
  sessionTree,
  switcherProjects,
  type Project,
} from "./projects";
import { SessionMenu, type MenuAction } from "./SessionMenu";
import type { GitStatus } from "./feature";
import { selection } from "./selection";
import { ArchiveBusyDialog, DeleteSeveralDialog } from "./SeveralDialogs";
import { countText, type WorktreeToRemove } from "./severalSessions";
import {
  filterParts,
  isFiltered,
  matchesFilter,
  NO_FILTER,
  nothingText,
  SORT_LABELS,
  sortFigure,
  sortSessions,
  STATE_LABELS,
  STATES,
  type SessionState,
} from "./sessionFilter";
import { SearchResults } from "./SessionSearch";
import { SubagentsMark } from "./SubagentOverview";
import "./SessionList.css";

interface OpenMenu {
  id: string;
  label: string;
  actions: MenuAction[];
  at: { x: number; y: number };
  returnTo: HTMLElement;
  trigger?: HTMLElement;
}

const WAIT = "Wait for the reply to finish";
const UNDO_FOR = 10_000;
const PIN = "M6 2.5h4l-.5 4 2.5 2.5H4L6.5 6.5zM8 9v4.5";
const SPEECH = "M3 3h10a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1H8l-3 2.5v-2.5H3a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z";
const BIN = "M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.7 9h5.6l.7-9";

const rings = createEntrances();
const arrivals = createEntrances();

// Keyed by the waiting request, so each new question rings once.
const NeedsYouGlyph = (props: { session: SessionSummary }) => (
  <svg
    class="session-glyph needs"
    classList={{ ring: rings.fresh(`${props.session.id}:${runs.get(props.session.id)?.permissions[0]?.requestId}`) }}
    viewBox="0 0 14 14"
    aria-hidden="true"
  >
    <circle cx="7" cy="7" r="5.5" />
    <path d="M7 4v3.3M7 9.8h.01" />
  </svg>
);
const GROUP_SIZE = 3;

const sleepNote = (id: string) => {
  const next = sleeping(id) && nextWakeup(id);
  return next && !next.problem ? `Until ${resetText(next.at, Date.now())}` : null;
};

export function SessionList() {
  const [sessions, { refetch, mutate }] = createResource(async (_: true, { value }: { value?: SessionSummary[] }) =>
    keepUnchanged(value ?? [], await executeCommand<SessionSummary[]>("session.list")),
  );
  const [now, setNow] = createSignal(Date.now());
  const [menu, setMenu] = createSignal<OpenMenu | null>(null);
  const [editing, setEditing] = createSignal<string | null>(null);
  const [problem, setProblem] = createSignal<string | null>(null);
  const [addingTo, setAddingTo] = createSignal<SessionSummary | null>(null);
  const [query, setQuery] = createSignal("");
  const [searchOpen, setSearchOpen] = createSignal(false);
  const searching = () => query().trim().length > 0;
  let searchButton: HTMLButtonElement | undefined;

  const clock = setInterval(() => setNow(Date.now()), 30_000);
  const sub = events.on("sidecar.event", ({ payload: event }) => {
    if (event.type === "sessions.changed") {
      void Promise.resolve(refetch()).then(() => sessionPulls.reload(folderOf));
      refreshGit();
      refreshPulls();
    }
    if (event.type !== "error" || typeof event.payload.command !== "object") return;
    const { type } = event.payload.command;
    if (type === "session.rename" || type === "session.delete") {
      setProblem(`Couldn't update Claude Code's transcript: ${event.payload.message}`);
    }
  });

  const all = () => sessions.latest ?? [];
  const folderOf = (sessionId: string) => all().find((session) => session.id === sessionId)?.folder ?? "";
  const firstLoad = () => sessions.state === "pending" || (sessions.state === "unresolved" && !sessions.error);
  const loadPhase = createLoadPhase(firstLoad);

  // Rows already listed when the sidebar loads, or in projects not on screen, don't play an entrance later.
  let primed = false;
  createEffect(() => {
    arrivals.seed(all().map((session) => session.id));
    if (sessions.state === "ready") primed = true;
  });
  const projects = () => switcherProjects(all(), currentProject.folder());
  const selectedKey = () => projectKey(currentProject.folder());
  const selected = (): Project =>
    groupProjects(all()).find((project) => project.key === selectedKey()) ?? projectFor(currentProject.folder());
  const inView = (session: SessionSummary) => currentProject.all() || projectKey(session.folder) === selectedKey();
  const shown = () => all().filter((session) => inView(session) && !session.archivedAt);
  const archived = () =>
    all()
      .filter((session) => inView(session) && session.archivedAt)
      .sort((a, b) => b.archivedAt! - a.archivedAt!);
  createEffect(() => sessions.state === "ready" && !archived().length && archiveView.set(false));

  const running = (session: SessionSummary) => runs.running(session.id);
  const atLimit = (session: SessionSummary) =>
    !running(session) && (session.limitReached || !!runs.get(session.id)?.limited);
  const needsYou = (session: SessionSummary) => runs.needsYou(session.id) || atLimit(session);
  const didFail = (session: SessionSummary) => session.outcome === "failed" && !running(session);
  const statesOf = (session: SessionSummary) => {
    const is: Record<SessionState, boolean> = {
      needsYou: needsYou(session),
      running: running(session) && !needsYou(session),
      failed: didFail(session),
      unread: session.unread,
    };
    return STATES.filter((state) => is[state]);
  };

  const place = () => (currentProject.all() ? "*" : selectedKey());
  const sort = () => listView.order(place());
  const filtered = () => isFiltered(listView.filter());
  const matches = (session: SessionSummary) => matchesFilter(session, statesOf(session), listView.filter(), now());
  const [filtering, setFiltering] = createSignal(false);
  let filterButton!: HTMLButtonElement;

  // A session that stops matching stays until you leave the list, so rows don't vanish under the pointer.
  const [inList, setInList] = createSignal(false);
  const found = createMemo<{ view: string; ids: Set<string> }>((before) => {
    const view = JSON.stringify([place(), listView.filter()]);
    const ids = new Set(
      shown()
        .filter(matches)
        .map((session) => session.id),
    );
    if (inList() && before?.view === view) before.ids.forEach((id) => ids.add(id));
    return { view, ids };
  });
  const matched = createMemo(() => (filtered() ? shown().filter((session) => found().ids.has(session.id)) : shown()));
  const matchedElsewhere = () =>
    all().filter((session) => !inView(session) && !session.archivedAt && matches(session)).length;
  const pinned = () => sortSessions(matched(), sort()).filter((session) => session.pinned);
  const recent = () => sortSessions(matched(), sort()).filter((session) => !session.pinned);
  const folded = (id: string) => !filtered() && collapsed.has(id);
  const loose = () => all().filter((session) => projectKey(session.folder) === "").length;

  const projectOf = (session: SessionSummary) =>
    groupProjects(all()).find((project) => project.key === projectKey(session.folder));
  const live = (session: SessionSummary) => runs.running(session.id) || runs.needsYou(session.id);
  const liveSessions = () => all().filter(live);
  const liveKeys = () => new Set(liveSessions().map((session) => projectKey(session.folder)));
  const groups = () =>
    projectsByName(recent()).map((project) => {
      const { tops, subs } = sessionTree(sortSessions(project.sessions, sort()));
      const family = (session: SessionSummary) => [session, ...(subs.get(session.id) ?? [])];
      const top = tops.filter((session, index) => filtered() || index < GROUP_SIZE || family(session).some(live));
      const all = shown().filter((session) => !session.pinned && projectKey(session.folder) === project.key).length;
      const count = filtered() ? `${project.sessions.length} of ${all}` : `${all}`;
      return { project, count, top, subs, more: project.sessions.length - top.flatMap(family).length };
    });
  const tree = createMemo(() => sessionTree(recent()));
  const grouped = createMemo(() => groupList(tree().tops));
  const familyOf = (session: SessionSummary) => [session, ...(tree().subs.get(session.id) ?? [])];
  const groupSessions = (name: string) => (grouped().groups.get(name) ?? []).flatMap(familyOf);
  const foldKey = (name: string) => `group:${selectedKey()}:${name}`;
  const openTops = () => tree().tops.filter((session) => !session.group || !folded(foldKey(session.group)));
  const unfolded = (tops: SessionSummary[], subs: Map<string, SessionSummary[]>) =>
    tops.flatMap((session) => [session, ...(folded(session.id) ? [] : (subs.get(session.id) ?? []))]);
  const listed = (session: SessionSummary) =>
    inView(session) &&
    (session.pinned ||
      (currentProject.all()
        ? groups().some((group) => unfolded(group.top, group.subs).includes(session))
        : unfolded(openTops(), tree().subs).includes(session)));
  // A folded group has a mark for what is in it.
  const marked = (session: SessionSummary) =>
    listed(session) ||
    (!currentProject.all() && inView(session) && unfolded(tree().tops, tree().subs).includes(session));
  const liveElsewhere = () =>
    liveSessions().filter((session) => (filtered() && !session.archivedAt ? !inView(session) : !marked(session)));

  const pullFolders = createMemo(
    () => [...new Map(shown().map((session) => [projectKey(session.folder), session.folder ?? ""])).values()],
    [],
    { equals: (a, b) => a.join("|") === b.join("|") },
  );
  const refreshPulls = () => {
    for (const folder of pullFolders()) void sessionPulls.refresh(folder);
  };
  createEffect(refreshPulls);
  void sessionPulls.reload(folderOf);
  // Checks finish without anything changing here.
  const pullClock = setInterval(() => document.hasFocus() && refreshPulls(), 60_000);
  addEventListener("focus", refreshPulls);
  onCleanup(() => {
    clearInterval(pullClock);
    removeEventListener("focus", refreshPulls);
  });

  const choose = (choice: ProjectChoice) => void executeCommand("project.switch", choice);

  const openFolder = async () => {
    const picked = await executeCommand<string | null>("session.chooseFolder", {
      defaultPath: currentProject.folder() || undefined,
    });
    if (picked) choose({ path: picked });
  };

  const onShortcut = (e: KeyboardEvent) => {
    if (!e.ctrlKey || e.altKey || e.shiftKey || e.metaKey) return;
    if (e.key === "p" || e.key === "P") {
      document.querySelector<HTMLButtonElement>(".project-switch")?.click();
    } else if (e.key === "0") {
      choose({ all: true });
    } else if (/^[1-9]$/.test(e.key)) {
      const project = projects()[Number(e.key) - 1];
      if (!project?.path) return;
      choose({ path: project.path });
    } else return;
    e.preventDefault();
  };
  addEventListener("keydown", onShortcut);

  onCleanup(() => {
    clearInterval(clock);
    sub.dispose();
    removeEventListener("keydown", onShortcut);
  });

  const closeSearch = () => {
    setQuery("");
    setSearchOpen(false);
    searchButton?.focus();
  };

  // A folded session answers for its subsessions too.
  const unread = (session: SessionSummary, subs: SessionSummary[] = []) =>
    session.unread || (folded(session.id) && subs.some((sub) => sub.unread));

  const failed = (error: unknown) => setProblem(String(error));
  const focusRow = (id: string) =>
    queueMicrotask(() => document.querySelector<HTMLElement>(`.session-row[data-session="${id}"]`)?.focus());

  const startRename = (session: SessionSummary) => {
    if (!running(session)) setEditing(session.id);
  };

  const finishRename = (session: SessionSummary, value: string | null) => {
    if (editing() !== session.id) return;
    setEditing(null);
    focusRow(session.id);
    const title = value?.trim().replace(/\s+/g, " ");
    if (!title || title === session.title) return;
    mutate((list) => list?.map((item) => (item.id === session.id ? { ...item, title } : item)));
    executeCommand("session.rename", { sessionId: session.id, title }).catch((error: unknown) => {
      failed(error);
      void refetch();
    });
  };

  const togglePin = (session: SessionSummary) =>
    executeCommand("session.pin", { sessionId: session.id, pinned: !session.pinned }).catch(failed);

  const toggleUnread = (session: SessionSummary) =>
    executeCommand("session.markUnread", { sessionId: session.id, unread: !session.unread }).catch(failed);

  const [undoable, setUndoable] = createSignal<{ text: string; undo(): Promise<unknown> } | null>(null);
  let undoTimer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(undoTimer));

  const offerUndo = (text: string, undo: () => Promise<unknown>) => {
    setUndoable({ text, undo });
    clearTimeout(undoTimer);
    undoTimer = setTimeout(() => setUndoable(null), UNDO_FOR);
  };

  // The rows leave with the focus in them, so it goes to the one that takes their place.
  const listedRows = () => [...document.querySelectorAll<HTMLElement>(".session-scroll .session-row[data-session]")];
  const nextTo = (sessionIds: string[]) => {
    const rows = listedRows();
    const focused = rows.indexOf(document.activeElement as HTMLElement);
    if (focused < 0) return undefined;
    const stays = (row: HTMLElement) => !sessionIds.includes(row.dataset.session!);
    return (rows.slice(focused).find(stays) ?? rows.slice(0, focused).reverse().find(stays))?.dataset.session;
  };

  const move = async (command: "session.archive" | "session.unarchive", sessionIds: string[]) => {
    const next = nextTo(sessionIds);
    try {
      const moved = await executeCommand<string[] | null>(command, { sessionIds });
      await refetch();
      if (next) focusRow(next);
      return moved ?? [];
    } catch (error) {
      failed(error);
      return null;
    }
  };

  const archive = async (session: SessionSummary) => {
    const sessionIds = await move("session.archive", [session.id]);
    if (sessionIds?.length) offerUndo(archivedText([session]), () => move("session.unarchive", sessionIds));
  };

  const undo = () => {
    const last = undoable();
    setUndoable(null);
    if (last) void last.undo().catch(failed);
  };

  const remove = (session: SessionSummary) => executeCommand("session.delete", { session }).catch(failed);

  const icon = (path: string) => (
    <svg viewBox="0 0 16 16">
      <path d={path} />
    </svg>
  );

  const pullIcon = (sign: string) =>
    icon(
      `M4.5 5.1v5.8M6.1 3.5a1.6 1.6 0 1 1-3.2 0 1.6 1.6 0 0 1 3.2 0zM6.1 12.5a1.6 1.6 0 1 1-3.2 0 1.6 1.6 0 0 1 3.2 0z${sign}`,
    );

  const notFrom = (session: SessionSummary, pull: SessionPull) =>
    sessionPulls.link(session.folder ?? "", { sessionId: session.id, repo: pull.repo, number: pull.number }, "removed");

  const pullActions = (session: SessionSummary): MenuAction[] => {
    const pulls = sessionPulls.of(session.id).filter(known);
    return [
      {
        label: "Add a pull request…",
        icon: pullIcon("M11 5.5v5M8.5 8h5"),
        separated: true,
        run: () => setAddingTo(session),
      },
      ...pulls.map((pull) => ({
        label: pulls.length > 1 ? `#${pull.number} is not from this session` : "Not from this session",
        icon: pullIcon("M8.5 8h5"),
        run: () => void notFrom(session, pull).catch(failed),
      })),
    ];
  };

  const picked = createMemo(() => all().filter((session) => selection.has(session.id)));
  const idle = () => picked().filter((session) => !running(session));
  const several = () => picked().length > 1;
  const [asking, setAsking] = createSignal<"archive" | "delete" | null>(null);

  createEffect(() => {
    if (searching()) return selection.clear();
    if (sessions.state !== "ready") return;
    selection.keep((archiveView.open() ? archived() : shown().filter(listed)).map((session) => session.id));
  });
  onCleanup(() => selection.clear());

  const selectAgain = (sessionIds: string[]) => () => selection.set(sessionIds);

  const archiveThese = async (these: SessionSummary[]) => {
    const moved = await move(
      "session.archive",
      these.map((session) => session.id),
    );
    if (!moved?.length) return;
    offerUndo(archivedText(these.filter((session) => moved.includes(session.id))), () =>
      move("session.unarchive", moved).then(selectAgain(moved)),
    );
  };

  const stopped = async (session: SessionSummary) => {
    if (!(await stopSession(session.id)))
      throw new Error(`Couldn't stop “${sessionTitle(session)}”, so it stays in the list.`);
  };

  const archivePicked = () => {
    if (!idle().length) return;
    if (idle().length < picked().length) setAsking("archive");
    else void archiveThese(picked());
  };

  const archiveAnswered = async (stop: boolean) => {
    const these = stop ? picked() : idle();
    setAsking(null);
    if (stop) {
      const results = await Promise.allSettled(these.filter(running).map(stopped));
      const failure = results.find((result) => result.status === "rejected");
      if (failure) failed(failure.reason);
    }
    await archiveThese(these.filter((session) => !running(session)));
    if (!stop) selection.clear();
  };

  const bringBackPicked = async () => {
    const sessionIds = selection.ids();
    if (!(await move("session.unarchive", sessionIds))) return;
    selection.clear();
    offerUndo(`${countText(sessionIds.length)} brought back`, () => move("session.archive", sessionIds));
  };

  const markPicked = async (
    command: "session.pin" | "session.markUnread",
    key: "pinned" | "unread",
    to: boolean,
    done: string,
  ) => {
    const changing = picked().filter((session) => session[key] !== to);
    const set = (value: boolean) =>
      Promise.all(changing.map(({ id }) => executeCommand(command, { sessionId: id, [key]: value })));
    selection.clear();
    try {
      await set(to);
      offerUndo(`${countText(changing.length)} ${done}`, () => set(!to));
    } catch (error) {
      failed(error);
    }
  };

  const deletePicked = () => {
    if (picked().length === 1) void remove(picked()[0]);
    else if (idle().length) setAsking("delete");
  };

  const deleteAnswered = async (worktrees: WorktreeToRemove[]) => {
    const these = idle();
    const stay = picked().filter(running);
    setAsking(null);
    const reasons: string[] = [];
    for (const session of these) {
      try {
        await executeCommand("session.deleteConfirmed", { session });
      } catch (error) {
        stay.push(session);
        reasons.push(`“${sessionTitle(session)}” is still here. ${String(error)}`);
      }
    }
    const left = new Set(stay.map((session) => session.id));
    for (const { repo, path, sessionIds } of worktrees) {
      if (sessionIds.some((id) => left.has(id))) continue;
      await executeCommand("project.removeWorktree", { repo, path, force: false }).catch((error) =>
        reasons.push(String(error)),
      );
    }
    await refetch();
    selection.set([...left]);
    if (reasons.length) setProblem(reasons.join("\n"));
  };

  const renameAction = (session: SessionSummary): MenuAction => ({
    label: "Rename",
    icon: icon("M10.5 2.5l3 3-8 8h-3v-3z"),
    shortcut: "F2",
    disabledReason: running(session) ? WAIT : undefined,
    run: () => startRename(session),
  });

  const deleteAction = (session: SessionSummary): MenuAction => ({
    label: "Delete…",
    separated: true,
    icon: icon(BIN),
    shortcut: "Shift+Del",
    danger: true,
    disabledReason: running(session) ? WAIT : undefined,
    run: () => void remove(session),
  });

  const [moving, setMoving] = createSignal<{ sessions: SessionSummary[]; at: { x: number; y: number } } | null>(null);
  const [editingGroup, setEditingGroup] = createSignal<string | null>(null);

  const near = (session: SessionSummary) =>
    all().filter((other) => projectKey(other.folder) === projectKey(session.folder));
  const subsOf = (session: SessionSummary) => sessionTree(near(session)).subs.get(session.id) ?? [];
  const above = (session: SessionSummary) =>
    sessionTree(near(session).filter((other) => !other.archivedAt && !other.pinned)).tops.find(
      (top) => top.id !== session.id && subsOf(top).some((sub) => sub.id === session.id),
    );

  const setGroup = async (sessions: SessionSummary[], group: string | null) => {
    try {
      await executeCommand("session.setGroup", { sessionIds: sessions.map((session) => session.id), group });
      await refetch();
      return true;
    } catch (error) {
      failed(error);
      return false;
    }
  };

  const setGroupsBack = async (sessions: SessionSummary[]) => {
    for (const group of new Set(sessions.map((session) => session.group)))
      await setGroup(
        sessions.filter((session) => session.group === group),
        group,
      );
  };

  /** Subsessions stay with the session they are under. */
  const moveTo = async (sessions: SessionSummary[], name: string | null) => {
    if (!sessions.length) return;
    const group = name && (namedLike(groupsOf(near(sessions[0])), name) ?? tidyName(name));
    const these = [...new Set(sessions.flatMap((session) => [session, ...subsOf(session)]))].filter(
      (session) => session.group !== group,
    );
    if (!these.length || !(await setGroup(these, group))) return;
    selection.clear();
    if (document.activeElement === document.body) focusRow(sessions[0].id);
    const what = sessions.length === 1 ? `“${sessionTitle(sessions[0])}”` : countText(sessions.length);
    offerUndo(group ? `${what} moved to ${group}` : `${what} moved out`, () => setGroupsBack(these));
  };

  /** Everything with this heading, with what is archived or pinned. */
  const inGroup = (name: string) =>
    all().filter((session) => session.group === name && projectKey(session.folder) === selectedKey());

  const focusGroup = (name: string) =>
    queueMicrotask(() =>
      document.querySelector<HTMLElement>(`[data-group="${CSS.escape(name)}"] .session-heading-fold`)?.focus(),
    );

  const finishGroupRename = async (name: string, value: string | null) => {
    if (editingGroup() !== name) return;
    setEditingGroup(null);
    const next = tidyName(value ?? "");
    const taken = namedLike(groupsOf(near(inGroup(name)[0])), next);
    if (!next || next === name) return focusGroup(name);
    if (taken && taken !== name) {
      setProblem(`There's already a group called “${taken}”.`);
      return focusGroup(name);
    }
    if (collapsed.has(foldKey(name)) !== collapsed.has(foldKey(next))) collapsed.toggle(foldKey(next));
    if (await setGroup(inGroup(name), next)) focusGroup(next);
  };

  const removeGroup = async (name: string) => {
    const these = inGroup(name);
    if (await setGroup(these, null)) offerUndo(`Group ${name} removed`, () => setGroup(these, name));
  };

  const archiveGroup = async (name: string) => {
    const these = groupSessions(name);
    const moved = await move(
      "session.archive",
      these.map((session) => session.id),
    );
    if (moved?.length)
      offerUndo(archivedText(these.filter((session) => moved.includes(session.id))), () =>
        move("session.unarchive", moved),
      );
  };

  const groupActions = (name: string): MenuAction[] => {
    const count = groupSessions(name).length;
    return [
      {
        label: "Rename",
        icon: icon("M10.5 2.5l3 3-8 8h-3v-3z"),
        shortcut: "F2",
        run: () => setEditingGroup(name),
      },
      {
        label: count === 1 ? "Archive its session" : `Archive all ${count}`,
        icon: icon(ARCHIVE_PATH),
        disabledReason: filtered()
          ? "Clear the filter first, as it hides some of them"
          : groupSessions(name).some(running)
            ? WAIT
            : undefined,
        run: () => void archiveGroup(name),
      },
      {
        label: "Remove group",
        icon: icon("M4 4l8 8M12 4l-8 8"),
        note: "Sessions stay",
        run: () => void removeGroup(name),
      },
    ];
  };
  const groupMenu = (name: string) => ({
    id: `group:${name}`,
    label: `Actions for the group ${name}`,
    actions: groupActions(name),
  });

  const pickGroup = (sessions: SessionSummary[], at?: { x: number; y: number }) => {
    const box = document
      .querySelector<HTMLElement>(
        sessions.length > 1 ? ".session-picked" : `.session-row[data-session="${sessions[0].id}"]`,
      )
      ?.getBoundingClientRect();
    setMoving({ sessions, at: at ?? { x: box?.left ?? 0, y: box?.bottom ?? 0 } });
  };
  const pickedApart = () =>
    new Set(picked().map((session) => projectKey(session.folder))).size > 1
      ? "They're in different projects"
      : undefined;

  const groupAction = (session: SessionSummary): MenuAction => {
    const top = above(session);
    return {
      label: "Move to group…",
      icon: <FolderIcon />,
      disabledReason: top && `It stays with “${sessionTitle(top)}”`,
      run: () => {
        const at = menuAt;
        queueMicrotask(() => pickGroup([session], at));
      },
    };
  };

  const exportAction = (session: SessionSummary): MenuAction => ({
    label: "Export…",
    icon: icon("M8 9.5v-7M5.5 5 8 2.5 10.5 5M3 9.5v4h10v-4"),
    run: () => void executeCommand("session.export", { sessionId: session.id, title: sessionTitle(session) }),
  });

  const boardAction = (session: SessionSummary): MenuAction => ({
    label: session.onBoard ? "Open its card" : "Move to board…",
    icon: icon("M2.5 2.5h4v11h-4zM9.5 2.5h4v7h-4z"),
    disabledReason: session.onBoard
      ? undefined
      : runs.get(session.id)?.setup
        ? "Its worktree isn't ready yet"
        : session.worktree
          ? undefined
          : "It doesn't work in a worktree of its own",
    run: () =>
      void (
        session.onBoard
          ? executeCommand("board.openSession", { sessionId: session.id })
          : executeCommand("board.moveSession", session)
      ).catch(failed),
  });

  const openBeside = (sessionId: string, side?: Side) => void executeCommand("session.showBeside", { sessionId, side });

  const openWindow = (sessionId: string, at?: [number, number]) =>
    void executeCommand("session.openWindow", { sessionId, at });

  const archivedActions = (session: SessionSummary): MenuAction[] => [
    {
      label: "Bring back",
      icon: icon("M3 6.5h7a3 3 0 0 1 0 6H7M5.5 4 3 6.5 5.5 9"),
      run: () => void move("session.unarchive", [session.id]),
    },
    renameAction(session),
    exportAction(session),
    deleteAction(session),
  ];

  const actions = (session: SessionSummary): MenuAction[] => [
    {
      label: session.pinned ? "Unpin" : "Pin",
      icon: icon(PIN),
      run: () => void togglePin(session),
    },
    renameAction(session),
    groupAction(session),
    {
      label: session.unread ? "Mark as read" : "Mark as unread",
      icon: icon(SPEECH),
      run: () => void toggleUnread(session),
    },
    {
      label: "Open in split",
      icon: icon("M2.5 3.5h11v9h-11zM8 3.5v9"),
      shortcut: "Ctrl+Enter",
      disabledReason: current.isOpen(session.id) && !current.onPage() ? "It's open already" : undefined,
      run: () => openBeside(session.id),
    },
    {
      label: ownWindows.has(session.id) ? "Show its window" : "Open in its own window",
      icon: icon("M6.5 4H3v9h9V9.5M8.5 3H13v4.5M13 3 7.5 8.5"),
      shortcut: "Shift+Enter",
      disabledReason: runs.get(session.id)?.setup ? "Its worktree isn't ready yet" : undefined,
      run: () => openWindow(session.id),
    },
    ...(session.folder && sessionPulls.unreachable() !== "signedOut" ? pullActions(session) : []),
    exportAction(session),
    boardAction(session),
    ...addedItems("session", { sessionId: session.id }),
    {
      label: "Archive",
      icon: icon(ARCHIVE_PATH),
      shortcut: "Del",
      separated: true,
      disabledReason: running(session) ? WAIT : undefined,
      run: () => void archive(session),
    },
    deleteAction(session),
  ];

  const pickedActions = (): MenuAction[] => {
    const pin = picked().some((session) => !session.pinned);
    const unread = picked().some((session) => !session.unread);
    const marks: MenuAction[] = [
      {
        label: pin ? "Pin" : "Unpin",
        icon: icon(PIN),
        run: () => void markPicked("session.pin", "pinned", pin, pin ? "pinned" : "unpinned"),
      },
      {
        label: unread ? "Mark as unread" : "Mark as read",
        icon: icon(SPEECH),
        run: () => void markPicked("session.markUnread", "unread", unread, unread ? "marked unread" : "marked read"),
      },
    ];
    return [
      ...(archiveView.open()
        ? []
        : [
            ...marks,
            {
              label: "Move to group…",
              icon: <FolderIcon />,
              disabledReason: pickedApart(),
              run: () => queueMicrotask(() => pickGroup(picked())),
            },
          ]),
      {
        label: "Delete…",
        icon: icon(BIN),
        shortcut: "Shift+Del",
        separated: !archiveView.open(),
        danger: true,
        disabledReason: idle().length ? undefined : WAIT,
        run: deletePicked,
      },
    ];
  };
  const pickedMenu = () => ({
    id: "selection",
    label: `Actions for ${countText(picked().length)}`,
    actions: pickedActions(),
  });

  const openHome = (path: string) => void executeCommand("project.openHome", { path });

  const removeProject = async (project: Project) => {
    if (!project.path) return;
    try {
      await executeCommand("project.remove", { path: project.path });
      const showing = all().some(
        (session) => session.id === current.id() && projectKey(session.folder) === project.key,
      );
      if (showing || projectKey(current.home() ?? current.worktrees() ?? current.running()) === project.key)
        current.startNew();
      mutate((list) => list?.filter((session) => projectKey(session.folder) !== project.key));
      currentProject.set("");
      await refetch();
    } catch (error) {
      failed(error);
    }
  };

  const projectActions = (project: Project): MenuAction[] => [
    {
      label: "Open project home",
      icon: icon("M2.5 3.5h11v9h-11zM2.5 6h11"),
      run: () => openHome(project.path ?? ""),
    },
    {
      label: "Project settings",
      icon: icon("M2 5h6M11 5h3M2 11h3M8 11h6M9.5 3.5v3M6.5 9.5v3"),
      run: () => void executeCommand("project.showSettings", { path: project.path ?? "" }),
    },
    {
      label: "Remove from Tenhand",
      icon: icon("M4 4l8 8M12 4l-8 8"),
      danger: true,
      disabledReason: liveSessions().some((session) => running(session) && projectKey(session.folder) === project.key)
        ? WAIT
        : undefined,
      run: () => void removeProject(project),
    },
  ];

  let menuAt: { x: number; y: number } | undefined;
  createEffect(() => {
    const open = menu();
    if (open) menuAt = open.at;
  });

  const closeMenu = (refocus: boolean) => {
    const open = menu();
    setMenu(null);
    if (refocus) open?.returnTo.focus();
  };

  const sessionMenu = (session: SessionSummary) => ({
    id: `session:${session.id}`,
    label: `Actions for ${sessionTitle(session)}`,
    actions: session.archivedAt ? archivedActions(session) : actions(session),
  });

  const isMenuOpen = (id: string) => menu()?.id === id;

  const openBelow = (content: Omit<OpenMenu, "at" | "returnTo" | "trigger">, button: HTMLElement) => {
    if (isMenuOpen(content.id)) return closeMenu(false);
    const box = button.getBoundingClientRect();
    setMenu({ ...content, at: { x: box.left, y: box.bottom + 4 }, returnTo: button, trigger: button });
  };

  const openAt = (content: Omit<OpenMenu, "at" | "returnTo" | "trigger">, anchor: HTMLElement, e: MouseEvent) => {
    e.preventDefault();
    const fromKeyboard = e.clientX === 0 && e.clientY === 0;
    const box = anchor.getBoundingClientRect();
    setMenu({
      ...content,
      at: fromKeyboard ? { x: box.left, y: box.bottom } : { x: e.clientX, y: e.clientY },
      returnTo: anchor,
    });
  };

  const onSwitcherMenu = (e: MouseEvent, trigger: HTMLElement) => {
    const project = selected();
    if (currentProject.all() || !project.path) return e.preventDefault();
    openAt(
      { id: `project:${project.key}`, label: `Actions for ${project.name}`, actions: projectActions(project) },
      trigger,
      e,
    );
  };

  const onContextMenu = (session: SessionSummary, e: MouseEvent) => {
    const row = (e.currentTarget as HTMLElement).querySelector<HTMLElement>(".session-row");
    if (row) openAt(several() && selection.has(session.id) ? pickedMenu() : sessionMenu(session), row, e);
  };

  const listedIds = () => listedRows().map((row) => row.dataset.session!);

  const onRowClick = (session: SessionSummary, e: MouseEvent) => {
    if (e.shiftKey) selection.extend(session.id, listedIds(), current.id());
    else if (e.ctrlKey || selection.on()) selection.toggle(session.id);
    else current.open(session.id);
  };

  const toggleSelecting = () => {
    if (selection.on()) return selection.clear();
    selection.start();
    listedRows()[0]?.focus();
  };

  const clearSelection = () => {
    selection.clear();
    if (!(document.activeElement as HTMLElement | null)?.dataset.session) listedRows()[0]?.focus();
  };

  const onRowKeyDown = (session: SessionSummary, e: KeyboardEvent) => {
    if (e.ctrlKey && e.key === "Enter") openBeside(session.id);
    else if (e.shiftKey && e.key === "Enter") openWindow(session.id);
    else if (e.ctrlKey && e.key === " ") selection.toggle(session.id);
    else if (e.ctrlKey && e.key.toLowerCase() === "a") selection.set(listedIds());
    else if (e.key === "Escape" && selection.on()) selection.clear();
    else if (e.key === "Delete" && selection.on()) {
      if (e.shiftKey) deletePicked();
      else if (!archiveView.open()) archivePicked();
    } else if (e.key === "F2") startRename(session);
    else if (e.key === "Delete" && !running(session)) {
      if (e.shiftKey) void remove(session);
      else if (!session.archivedAt) void archive(session);
    } else return;
    e.preventDefault();
  };

  const Row = (props: { session: SessionSummary; pin?: boolean; subs?: SessionSummary[] }) => {
    const session = () => props.session;
    const groups = createMemo(() =>
      props.pin ? [] : pullGroups(session(), props.subs ?? [], folded(session().id), sessionPulls.of),
    );
    const pulls = createMemo(() => pullsIn(groups()));
    return (
      <li
        class="session-item"
        classList={{
          "menu-open": isMenuOpen(`session:${session().id}`),
          pin: props.pin,
          parent: !!props.subs?.length && !filtered(),
          arrive: primed && arrivals.fresh(session().id),
        }}
        style={{
          "--mark": pulls().length
            ? pulls().length > 1
              ? `${28 + 7 * String(pulls().length).length}px`
              : "24px"
            : "0px",
        }}
        onContextMenu={(e) => onContextMenu(session(), e)}
      >
        <Show
          when={editing() === session().id}
          fallback={
            <button
              type="button"
              class="session-row"
              classList={{ unread: unread(session(), props.subs), picked: selection.has(session().id) }}
              data-session={session().id}
              data-beside={
                current.split() && current.isOpen(session().id) && session().id !== current.id() ? "" : undefined
              }
              aria-current={session().id === current.id() && !current.onPage() ? "true" : undefined}
              data-tip-cut=".session-title"
              data-tip={sessionTitle(session())}
              aria-pressed={selection.on() ? selection.has(session().id) : undefined}
              onPointerDown={(e) =>
                !selection.on() &&
                sessionDrag.start(
                  e,
                  { id: session().id, title: sessionTitle(session()) },
                  ({ id, side, group, out }) => {
                    if (side) openBeside(id, side);
                    else if (group) void moveTo([above(session()) ?? session()], group);
                    else if (out) openWindow(id, out);
                  },
                )
              }
              onClick={(e) => onRowClick(session(), e)}
              onDblClick={(e) => !selection.on() && !e.ctrlKey && startRename(session())}
              onKeyDown={(e) => onRowKeyDown(session(), e)}
            >
              <Switch fallback={<span class="session-glyph" aria-hidden="true" />}>
                <Match when={selection.on()}>
                  <span class="session-check" aria-hidden="true">
                    <svg viewBox="0 0 16 16">
                      <path d="M3.5 8.5l3 3 6-7" />
                    </svg>
                  </span>
                </Match>
                <Match when={needsYou(session())}>
                  <NeedsYouGlyph session={session()} />
                </Match>
                <Match when={isPaused(runs.get(session().id))}>
                  <span class="session-glyph paused">
                    <ClockIcon />
                  </span>
                </Match>
                <Match when={running(session())}>
                  <Spinner />
                </Match>
                <Match when={sleepNote(session().id)}>
                  <span class="session-glyph paused">
                    <ClockIcon />
                  </span>
                </Match>
                <Match when={didFail(session())}>
                  <span class="session-glyph failed" aria-hidden="true" />
                </Match>
                <Match when={unread(session(), props.subs)}>
                  <span class="session-glyph unread" role="img" aria-label="Unread" />
                </Match>
                <Match when={props.pin}>
                  <svg class="session-pin" viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M6 2.5h4l-.5 4 2.5 2.5H4L6.5 6.5zM8 9v4.5" />
                  </svg>
                </Match>
              </Switch>
              <span class="session-line">
                <span class="session-title">{sessionTitle(session())}</span>
                <Show when={pulls()[0]?.mark.state === "failed"}>
                  <span class="session-checks" aria-hidden="true">
                    Checks failed
                  </span>
                </Show>
              </span>
              <Show when={pulls().length}>
                <span class="visually-hidden">, {spokenMark(pulls())}</span>
              </Show>
              <Show when={ownWindows.has(session().id)}>
                <span
                  class="session-runs"
                  role="img"
                  aria-label="In its own window"
                  data-tip="In its own window. Click to bring it to the front."
                >
                  <WindowIcon />
                </span>
              </Show>
              <Show when={commandRuns.live().some((run) => run.sessionId === session().id)}>
                <span class="session-runs" role="img" aria-label="A command runs" data-tip="A saved command runs">
                  <TerminalIcon />
                </span>
              </Show>
              <SubagentsMark sessionId={session().id} iconOnly={props.pin} />
              <Show when={drafts.get(session().id) && session().id !== current.id() && !needsYou(session())}>
                <span class="session-draft">Draft</span>
              </Show>
              <Show when={needsYou(session())}>
                <span class="session-needs">{atLimit(session()) ? "Limit reached" : "Needs you"}</span>
              </Show>
              <Show when={!needsYou(session()) && (waitNote(runs.get(session().id)?.wait) || sleepNote(session().id))}>
                {(note) => <span class="session-wait">{note()}</span>}
              </Show>
              <Show when={driving.uses(session().id) && session().id !== current.id() && !needsYou(session())}>
                <span class="session-wait">Uses its preview</span>
              </Show>
              <Show when={selection.on() && running(session()) && !needsYou(session())}>
                <span class="session-working">Working</span>
              </Show>
              <Show when={didFail(session()) && !props.pin}>
                <span class="session-failed">Failed</span>
              </Show>
              <Show when={session().archivedAt}>
                {(at) => <span class="session-archived-on">{archivedOn(at(), now())}</span>}
              </Show>
              <Show when={!props.pin && !session().archivedAt && sortFigure(session(), sort(), now())}>
                {(figure) => <span class="session-figure">{figure()}</span>}
              </Show>
            </button>
          }
        >
          <input
            class="session-rename"
            aria-label="Session name"
            maxLength={120}
            value={session().title ?? ""}
            ref={(input) =>
              queueMicrotask(() => {
                input.focus();
                input.select();
              })
            }
            onKeyDown={(e) => {
              if (e.key === "Enter") finishRename(session(), e.currentTarget.value);
              else if (e.key === "Escape") finishRename(session(), null);
              else return;
              e.preventDefault();
            }}
            onBlur={(e) => finishRename(session(), e.currentTarget.value)}
          />
        </Show>
        <Show when={editing() !== session().id && pulls().length}>
          <PullMark groups={groups()} now={now()} />
        </Show>
        <Show when={editing() !== session().id && !props.pin && !selection.on()}>
          <button
            type="button"
            class="session-more"
            tabindex="-1"
            aria-label={`More actions for ${sessionTitle(session())}`}
            aria-haspopup="menu"
            aria-expanded={isMenuOpen(`session:${session().id}`)}
            data-tip="More actions"
            onClick={(e) => openBelow(sessionMenu(session()), e.currentTarget)}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M3.5 8h.01M8 8h.01M12.5 8h.01" />
            </svg>
          </button>
        </Show>
        <Show when={editing() !== session().id && props.subs?.length && !filtered()}>
          <button
            type="button"
            class="session-fold"
            aria-label={`Subsessions of ${sessionTitle(session())}, ${props.subs?.length}`}
            aria-expanded={!collapsed.has(session().id)}
            data-tip={collapsed.has(session().id) ? "Show subsessions" : "Hide subsessions"}
            onClick={() => collapsed.toggle(session().id)}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="m6 3.5 4.5 4.5L6 12.5" />
            </svg>
          </button>
        </Show>
      </li>
    );
  };

  const Family = (props: { session: SessionSummary; subs: SessionSummary[] }) => (
    <>
      <Row session={props.session} subs={props.subs} />
      <Show when={props.subs.length && !folded(props.session.id)}>
        <li class="session-subs">
          <ul aria-label={`Subsessions of ${sessionTitle(props.session)}`}>
            <For each={props.subs}>{(session) => <Row session={session} />}</For>
          </ul>
        </li>
      </Show>
    </>
  );

  const Group = (props: { name: string }) => {
    const tops = () => grouped().groups.get(props.name) ?? [];
    const open = () => !folded(foldKey(props.name));
    const mark = () => (open() ? undefined : groupMark(groupSessions(props.name).map(statesOf)));
    const count = () => {
      const of = shown().filter((session) => session.group === props.name && !session.pinned).length;
      return filtered() ? `${groupSessions(props.name).length} of ${of}` : groupSessions(props.name).length;
    };
    const dropping = () => sessionDrag.dragged()?.group === props.name && !sessionDrag.dragged()?.side;
    return (
      <li data-group={props.name}>
        <div
          class="session-heading"
          classList={{ drop: dropping(), "menu-open": isMenuOpen(`group:${props.name}`) }}
          onContextMenu={(e) => openAt(groupMenu(props.name), e.currentTarget.querySelector("button")!, e)}
        >
          <Show
            when={editingGroup() === props.name}
            fallback={
              <>
                <button
                  type="button"
                  class="session-heading-fold"
                  aria-expanded={open()}
                  data-tip-cut=".session-group-name"
                  data-tip={props.name}
                  onClick={() => !filtered() && collapsed.toggle(foldKey(props.name))}
                  onKeyDown={(e) => {
                    if (e.key !== "F2") return;
                    e.preventDefault();
                    setEditingGroup(props.name);
                  }}
                >
                  <svg class="chevron" viewBox="0 0 16 16" aria-hidden="true">
                    <path d="m6 3.5 4.5 4.5L6 12.5" />
                  </svg>
                  <span class="session-group-name">{props.name}</span>
                  <span class="session-group-count">{count()}</span>
                  <Show when={mark()}>
                    {(state) => (
                      <span class="session-heading-mark" role="img" aria-label={STATE_LABELS[state()]}>
                        <Switch fallback={<span class="session-glyph unread" />}>
                          <Match when={state() === "needsYou"}>
                            <NeedsYouGlyph session={groupSessions(props.name).find(needsYou)!} />
                          </Match>
                          <Match when={state() === "failed"}>
                            <span class="session-glyph failed" />
                          </Match>
                          <Match when={state() === "running"}>
                            <Spinner />
                          </Match>
                        </Switch>
                      </span>
                    )}
                  </Show>
                </button>
                <button
                  type="button"
                  class="session-more"
                  tabindex="-1"
                  aria-label={`More actions for the group ${props.name}`}
                  aria-haspopup="menu"
                  aria-expanded={isMenuOpen(`group:${props.name}`)}
                  data-tip="More actions"
                  onClick={(e) => openBelow(groupMenu(props.name), e.currentTarget)}
                >
                  <svg viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M3.5 8h.01M8 8h.01M12.5 8h.01" />
                  </svg>
                </button>
              </>
            }
          >
            <input
              class="session-rename"
              aria-label="Group name"
              maxLength={120}
              value={props.name}
              ref={(input) =>
                queueMicrotask(() => {
                  input.focus();
                  input.select();
                })
              }
              onKeyDown={(e) => {
                if (e.key === "Enter") void finishGroupRename(props.name, e.currentTarget.value);
                else if (e.key === "Escape") void finishGroupRename(props.name, null);
                else return;
                e.preventDefault();
              }}
              onBlur={(e) => void finishGroupRename(props.name, e.currentTarget.value)}
            />
          </Show>
        </div>
        <Show when={open()}>
          <ul aria-label={props.name}>
            <For each={tops()}>
              {(session) => <Family session={session} subs={tree().subs.get(session.id) ?? []} />}
            </For>
          </ul>
        </Show>
      </li>
    );
  };

  const closeArchived = () => {
    archiveView.set(false);
    queueMicrotask(() => document.querySelector<HTMLElement>(".session-to-archive")?.focus());
  };

  const Archived = () => (
    <>
      <div class="session-archive-head">
        <button type="button" class="session-back" aria-label="Back to sessions" onClick={closeArchived}>
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M10 4L6 8l4 4" />
          </svg>
        </button>
        <b>Archived</b>
        <span class="session-group-count">{archived().length}</span>
        <button type="button" class="session-start-select" onClick={toggleSelecting}>
          {selection.on() ? "Done" : "Select"}
        </button>
      </div>
      <div class="session-scroll">
        <ul class="session-project-list" aria-label="Archived sessions">
          <For each={archived()}>{(session) => <Row session={session} />}</For>
        </ul>
      </div>
    </>
  );

  const startHint = () => {
    const keys = shortcutOf("session.new");
    return `Start one with New session${keys ? ` or ${keys}` : ""}. It shows here while it works.`;
  };

  const gitPath = () => (currentProject.all() ? "" : (selected().path ?? ""));
  const [git, { refetch: refetchGit }] = createResource(
    () => gitPath() || false,
    (path) => executeCommand<GitStatus | null>("project.gitStatus", { path }),
  );
  const [worktreeCount, { refetch: refetchWorktrees }] = createResource(
    () => gitPath() || false,
    (repo) => executeCommand<number>("project.countWorktrees", { repo }).catch(() => 0),
  );
  const worktreesTip = () => {
    const keys = shortcutOf("project.showWorktrees");
    return `Worktrees · ${worktreeCount.latest ?? 0}${keys ? ` (${keys})` : ""}`;
  };
  const gitLoading = () => !!gitPath() && git.state === "pending";
  const gitPhase = createLoadPhase(gitLoading);
  let gitTimer: ReturnType<typeof setTimeout> | undefined;
  const refreshGit = () => {
    clearTimeout(gitTimer);
    gitTimer = setTimeout(() => {
      if (!gitPath()) return;
      void refetchGit();
      void refetchWorktrees();
    }, 400);
  };
  addEventListener("focus", refreshGit);
  onCleanup(() => {
    clearTimeout(gitTimer);
    removeEventListener("focus", refreshGit);
  });

  const homeDisabled = () => currentProject.all() || !selected().path;

  return (
    <nav class="session-list" aria-label="Sessions">
      <ProjectSwitcher
        projects={projects()}
        selected={selected()}
        all={currentProject.all()}
        sessionCount={firstLoad() ? undefined : shown().length}
        counting={loadPhase() !== "quiet" || gitPhase() !== "quiet"}
        git={gitPath() && !git.error ? git.latest : undefined}
        gitLoading={gitLoading()}
        loose={loose()}
        liveKeys={liveKeys()}
        onPick={choose}
        onNewProject={() => void openFolder()}
        onContextMenu={onSwitcherMenu}
      />
      <div class="session-actions">
        <button
          type="button"
          class="session-new"
          data-tip={shortcutOf("session.new")}
          onClick={() => current.startNew()}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M8 3v10M3 8h10" />
          </svg>
          New session
        </button>
        <button
          type="button"
          class="session-icon-button"
          aria-label="Search sessions"
          aria-expanded={searchOpen() || !!query()}
          data-tip="Search sessions"
          ref={searchButton}
          onClick={() => (searchOpen() || query() ? closeSearch() : setSearchOpen(true))}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M7 11.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zM10.5 10.5 13.5 13.5" />
          </svg>
        </button>
        <button
          type="button"
          class="session-icon-button session-filter"
          classList={{ on: filtered() }}
          aria-label={filtered() ? `Filter and sort, ${filterParts(listView.filter()).join(", ")}` : "Filter and sort"}
          aria-haspopup="menu"
          aria-expanded={filtering()}
          data-tip={`Filter and sort${shortcutOf("session.filter") ? ` (${shortcutOf("session.filter")})` : ""}`}
          ref={filterButton}
          onClick={() => {
            if (searchOpen() || query()) closeSearch();
            archiveView.set(false);
            setFiltering(!filtering());
          }}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M2.5 4.5h11M4.5 8h7M6.5 11.5h3" />
          </svg>
        </button>
        <Show when={git.latest}>
          <button
            type="button"
            class="session-icon-button"
            aria-label={`Worktrees, ${worktreeCount.latest ?? 0}`}
            aria-current={current.worktrees() && projectKey(current.worktrees()) === selectedKey() ? "page" : undefined}
            data-tip={worktreesTip()}
            onClick={() => void executeCommand("project.showWorktrees", { path: selected().path ?? "" })}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <circle cx="4.5" cy="3.5" r="1.6" />
              <circle cx="4.5" cy="12.5" r="1.6" />
              <circle cx="11.5" cy="5.5" r="1.6" />
              <path d="M4.5 5.1v5.8M11.5 7.1c0 2.4-2 3.2-5 3.9" />
            </svg>
          </button>
        </Show>
        <Show
          when={!currentProject.all()}
          fallback={
            <button
              type="button"
              class="session-icon-button"
              aria-label="Running now"
              aria-pressed={!!current.running()}
              data-tip="Running now, in all projects"
              onClick={() => void executeCommand("project.showRunning")}
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M1.5 8.5h3l2-5 3 9 2-4h3" />
              </svg>
            </button>
          }
        >
          <button
            type="button"
            class="session-icon-button"
            aria-label="Project home"
            aria-pressed={!homeDisabled() && !!current.home() && projectKey(current.home()) === selectedKey()}
            data-tip={homeDisabled() ? "Pick a project to open its home" : "Project home"}
            aria-disabled={homeDisabled() || undefined}
            onClick={() => {
              if (!homeDisabled()) openHome(selected().path ?? "");
            }}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M2.5 7 8 2.5 13.5 7M4 6v7.5h8V6" />
            </svg>
          </button>
        </Show>
      </div>
      <Show when={searchOpen() || query()}>
        <div class="session-search">
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <circle cx="7" cy="7" r="4.5" />
            <path d="m10.5 10.5 3 3" />
          </svg>
          <input
            type="search"
            placeholder="Search every project"
            aria-label="Search sessions"
            value={query()}
            ref={(input) => queueMicrotask(() => input.focus())}
            onInput={(e) => setQuery(e.currentTarget.value)}
            onBlur={() => {
              if (!query()) setSearchOpen(false);
            }}
            onKeyDown={(e) => {
              if (e.key !== "Escape") return;
              if (query()) setQuery("");
              else closeSearch();
              e.preventDefault();
            }}
          />
        </div>
      </Show>
      <Show when={!searching() && !archiveView.open() && !firstLoad() && (filtered() || sort())}>
        <div class="session-filter-line">
          <span role="status">
            <Show
              when={filtered()}
              fallback={`Sorted by ${sort() === "created" ? "date created" : SORT_LABELS[sort()!].toLowerCase()}`}
            >
              <span class="long">{filterParts(listView.filter()).join(", ")}</span>
              <span class="short" aria-hidden="true">
                {filterParts(listView.filter()).length === 1
                  ? "1 filter"
                  : `${filterParts(listView.filter()).length} filters`}
              </span>
              {` · ${matched().length} of ${shown().length}`}
            </Show>
          </span>
          <button
            type="button"
            aria-label={filtered() ? "Clear the filter" : "Clear the sorting"}
            onClick={() => {
              if (filtered()) listView.setFilter(NO_FILTER);
              else listView.setOrder(place(), null);
              filterButton.focus();
            }}
          >
            Clear
          </button>
        </div>
      </Show>
      <Show when={problem()}>
        {(message) => (
          <p class="session-list-note session-problem" role="alert">
            <span>{message()}</span>
            <button type="button" class="session-dismiss" onClick={() => setProblem(null)}>
              Dismiss
            </button>
          </p>
        )}
      </Show>
      <For each={liveElsewhere()}>
        {(session) => (
          <button
            type="button"
            class="session-elsewhere"
            data-tip-cut="b"
            data-tip={sessionTitle(session)}
            onClick={() => current.open(session.id)}
          >
            <Show
              when={needsYou(session)}
              fallback={
                <Show when={isPaused(runs.get(session.id))} fallback={<Spinner />}>
                  <span class="session-glyph paused">
                    <ClockIcon />
                  </span>
                </Show>
              }
            >
              <NeedsYouGlyph session={session} />
            </Show>
            <span class="session-elsewhere-text">
              <b>{sessionTitle(session)}</b>
              <span>
                {atLimit(session)
                  ? "Limit reached"
                  : needsYou(session)
                    ? "Needs you"
                    : isPaused(runs.get(session.id))
                      ? "Waiting"
                      : "Running"}{" "}
                in {sessionPlace(session)}
              </span>
            </span>
            <Show when={projectOf(session)}>{(project) => <ProjectTile project={project()} />}</Show>
          </button>
        )}
      </For>
      <Show when={!searching()} fallback={<SearchResults query={query().trim()} now={now()} />}>
        <Show
          when={!sessions.error}
          fallback={
            <LoadNote
              failed
              title="Couldn't load sessions"
              body={String(sessions.error)}
              onRetry={() => void refetch()}
            />
          }
        >
          <Show
            when={shown().length || archived().length}
            fallback={
              <Show when={sessions.state === "ready"} fallback={<LoadingRows phase={loadPhase()} onRetry={refetch} />}>
                <div class="session-list-empty" role="status">
                  <b>No sessions yet</b>
                  <span>{startHint()}</span>
                </div>
              </Show>
            }
          >
            <Show when={!archiveView.open()} fallback={<Archived />}>
              <div
                class="session-scroll"
                onPointerEnter={() => setInList(true)}
                onPointerLeave={() => setInList(false)}
              >
                <Show when={shown().length && !matched().length}>
                  <div class="session-list-empty session-nothing">
                    <b>{nothingText(listView.filter(), currentProject.all() ? null : selected().name)}</b>
                    <Show when={matchedElsewhere()}>
                      {(count) => (
                        <span>
                          {count() === 1 ? "There is 1 in another project." : `There are ${count()} in other projects.`}
                        </span>
                      )}
                    </Show>
                    <div>
                      <Show when={matchedElsewhere()}>
                        <button type="button" onClick={() => choose({ all: true })}>
                          Show all projects
                        </button>
                      </Show>
                      <button type="button" onClick={() => listView.setFilter(NO_FILTER)}>
                        Clear filter
                      </button>
                    </div>
                  </div>
                </Show>
                <Show when={!shown().length}>
                  <p class="session-list-note">Every session here is archived.</p>
                </Show>
                <Show when={pinned().length}>
                  <ul class="session-pins" aria-label="Pinned">
                    <For each={pinned()}>{(session) => <Row session={session} pin />}</For>
                  </ul>
                </Show>
                <Show
                  when={currentProject.all()}
                  fallback={
                    <ul class="session-project-list" aria-label={`${selected().name} sessions`}>
                      <For each={grouped().items}>
                        {(item) =>
                          typeof item === "string" ? (
                            <Group name={item} />
                          ) : (
                            <Family session={item} subs={tree().subs.get(item.id) ?? []} />
                          )
                        }
                      </For>
                    </ul>
                  }
                >
                  <For each={groups()}>
                    {(group) => (
                      <section class="session-group" aria-label={group.project.name}>
                        <button
                          type="button"
                          class="session-group-head"
                          data-tip={`Switch to ${group.project.name}`}
                          onClick={() => choose({ path: group.project.path ?? "" })}
                        >
                          <ProjectTile project={group.project} />
                          <span class="session-group-name">{group.project.name}</span>
                          <span class="session-group-count">{group.count}</span>
                          <svg viewBox="0 0 16 16" aria-hidden="true">
                            <path d="m6 3.5 4.5 4.5L6 12.5" />
                          </svg>
                        </button>
                        <ul>
                          <For each={group.top}>
                            {(session) => <Family session={session} subs={group.subs.get(session.id) ?? []} />}
                          </For>
                        </ul>
                        <Show when={group.more > 0}>
                          <button
                            type="button"
                            class="session-group-more"
                            aria-label={`Show all ${group.project.sessions.length} ${group.project.name} sessions`}
                            onClick={() => choose({ path: group.project.path ?? "" })}
                          >
                            {group.more} more
                          </button>
                        </Show>
                      </section>
                    )}
                  </For>
                </Show>
                <Show when={archived().length}>
                  <button type="button" class="session-row session-to-archive" onClick={() => archiveView.set(true)}>
                    <ArchiveIcon />
                    <span class="session-title">Archived</span>
                    <span class="session-archived-on">{archived().length}</span>
                  </button>
                </Show>
              </div>
            </Show>
          </Show>
        </Show>
      </Show>
      <Show when={picked().length}>
        <div
          class="session-picked"
          role="toolbar"
          aria-label="Selected sessions"
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            e.preventDefault();
            clearSelection();
          }}
        >
          <b role="status">{picked().length} selected</b>
          <Show
            when={!archiveView.open()}
            fallback={
              <button type="button" class="session-picked-main" onClick={() => void bringBackPicked()}>
                Bring back
              </button>
            }
          >
            <button
              type="button"
              class="session-picked-main"
              aria-disabled={!idle().length || undefined}
              data-tip={idle().length ? "Archive (Del)" : WAIT}
              onClick={archivePicked}
            >
              Archive
            </button>
            <button
              type="button"
              class="session-picked-icon"
              aria-label="Move to group…"
              aria-disabled={!!pickedApart() || undefined}
              data-tip={pickedApart() ?? "Move to group…"}
              onClick={() => !pickedApart() && pickGroup(picked())}
            >
              <FolderIcon />
            </button>
          </Show>
          <button
            type="button"
            class="session-picked-icon"
            aria-label="More actions for the selection"
            aria-haspopup="menu"
            aria-expanded={isMenuOpen("selection")}
            data-tip="More actions"
            onClick={(e) => openBelow(pickedMenu(), e.currentTarget)}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M3.5 8h.01M8 8h.01M12.5 8h.01" stroke-width="2.4" />
            </svg>
          </button>
          <button
            type="button"
            class="session-picked-icon"
            aria-label="Clear selection"
            data-tip="Clear selection (Esc)"
            onClick={clearSelection}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M4.5 4.5l7 7m0-7l-7 7" />
            </svg>
          </button>
        </div>
      </Show>
      <Show when={asking() === "archive"}>
        <ArchiveBusyDialog
          sessions={picked()}
          busy={picked().filter(running)}
          onArchive={(stop) => void archiveAnswered(stop)}
          onCancel={() => setAsking(null)}
        />
      </Show>
      <Show when={asking() === "delete"}>
        <DeleteSeveralDialog
          sessions={idle()}
          all={all()}
          busy={picked().length - idle().length}
          onDelete={(worktrees) => void deleteAnswered(worktrees)}
          onCancel={() => setAsking(null)}
        />
      </Show>
      <Show when={undoable()}>
        {(last) => (
          <div class="session-undo" role="status">
            <span>{last().text}</span>
            <button type="button" onClick={undo}>
              Undo
            </button>
          </div>
        )}
      </Show>
      <Show when={addingTo()}>{(session) => <AddPull session={session()} onClose={() => setAddingTo(null)} />}</Show>
      <Show when={moving()}>
        {(open) => (
          <GroupPicker
            at={open().at}
            groups={groupsOf(near(open().sessions[0]).filter((session) => !session.archivedAt))}
            current={
              open().sessions.every((session) => session.group === open().sessions[0].group)
                ? open().sessions[0].group
                : undefined
            }
            onPick={(group) => void moveTo(open().sessions, group)}
            onClose={(refocus) => {
              const [first] = open().sessions;
              setMoving(null);
              if (refocus) focusRow(first.id);
            }}
          />
        )}
      </Show>
      <Show when={filtering()}>
        <FilterMenu
          trigger={filterButton}
          sessions={shown()}
          statesOf={statesOf}
          filter={listView.filter()}
          sort={sort()}
          onFilter={listView.setFilter}
          onSort={(next) => listView.setOrder(place(), next)}
          onClose={(refocus) => {
            setFiltering(false);
            if (refocus) filterButton.focus();
          }}
        />
      </Show>
      <Show when={menu()}>
        {(open) => (
          <SessionMenu
            label={open().label}
            at={open().at}
            trigger={open().trigger}
            actions={open().actions}
            onClose={closeMenu}
          />
        )}
      </Show>
    </nav>
  );
}

const ROW_WIDTHS = ["64%", "48%", "72%", "56%", "40%", "60%"];

function LoadingRows(props: { phase: LoadPhase; onRetry: () => void }) {
  return (
    <Show when={props.phase !== "quiet"}>
      <Show when={props.phase === "slow"}>
        <LoadNote
          title="Still loading sessions"
          body="This is taking longer than usual."
          onRetry={() => props.onRetry()}
        />
      </Show>
      <Busy label="Loading sessions" class="session-skeleton" still={props.phase === "slow"}>
        <For each={props.phase === "slow" ? ROW_WIDTHS.slice(0, 4) : ROW_WIDTHS}>
          {(width) => (
            <div class="session-skeleton-row">
              <Skeleton round width="10px" height="10px" />
              <Skeleton width={width} />
            </div>
          )}
        </For>
      </Busy>
    </Show>
  );
}
