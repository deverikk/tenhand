import { createEffect, createMemo, createResource, createSignal, For, Match, onCleanup, Show, Switch } from "solid-js";
import { events, executeCommand, shortcutOf } from "../../core";
import { Busy, createLoadPhase, LoadNote, Skeleton, type LoadPhase } from "../../ui/Loading";
import { createEntrances } from "../../ui/motion";
import { ClockIcon } from "../../ui/ClockIcon";
import { Spinner } from "../../ui/Spinner";
import { AddPull } from "./AddPull";
import { PullMark } from "./PullMark";
import { known, pullGroups, pullsIn, spokenMark, type SessionPull } from "./pullMarks";
import { sessionPulls } from "./sessionPulls";
import { waitNote } from "./waits";
import { archivedOn, archivedText } from "./archive";
import { ARCHIVE_PATH, ArchiveIcon } from "./ArchiveIcon";
import { archiveView } from "./archiveView";
import { collapsed } from "./collapsed";
import { drafts } from "./drafts";
import { current } from "./current";
import { currentProject } from "./folderState";
import { keepUnchanged, sessionPlace, sessionTitle, type SessionSummary } from "./history";
import { ProjectSwitcher, ProjectTile, type ProjectChoice } from "./ProjectSwitcher";
import { isPaused, runs } from "./runs";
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
import { SearchResults } from "./SessionSearch";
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
  const pinned = () => shown().filter((session) => session.pinned);
  const recent = () => shown().filter((session) => !session.pinned);
  const loose = () => all().filter((session) => projectKey(session.folder) === "").length;

  const projectOf = (session: SessionSummary) =>
    groupProjects(all()).find((project) => project.key === projectKey(session.folder));
  const live = (session: SessionSummary) => runs.running(session.id) || runs.needsYou(session.id);
  const liveSessions = () => all().filter(live);
  const liveKeys = () => new Set(liveSessions().map((session) => projectKey(session.folder)));
  const groups = () =>
    projectsByName(recent()).map((project) => {
      const { tops, subs } = sessionTree(project.sessions);
      const family = (session: SessionSummary) => [session, ...(subs.get(session.id) ?? [])];
      const top = tops.filter((session, index) => index < GROUP_SIZE || family(session).some(live));
      return { project, top, subs, more: project.sessions.length - top.flatMap(family).length };
    });
  const tree = createMemo(() => sessionTree(recent()));
  const unfolded = (tops: SessionSummary[], subs: Map<string, SessionSummary[]>) =>
    tops.flatMap((session) => [session, ...(collapsed.has(session.id) ? [] : (subs.get(session.id) ?? []))]);
  const listed = (session: SessionSummary) =>
    inView(session) &&
    (session.pinned ||
      (currentProject.all()
        ? groups().some((group) => unfolded(group.top, group.subs).includes(session))
        : unfolded(tree().tops, tree().subs).includes(session)));
  const liveElsewhere = () => liveSessions().filter((session) => !listed(session));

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
  const running = (session: SessionSummary) => runs.running(session.id);
  const needsYou = (session: SessionSummary) => runs.needsYou(session.id);
  const didFail = (session: SessionSummary) => session.outcome === "failed" && !running(session);

  // A folded session answers for its subsessions too.
  const unread = (session: SessionSummary, subs: SessionSummary[] = []) =>
    session.unread || (collapsed.has(session.id) && subs.some((sub) => sub.unread));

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

  const [undoable, setUndoable] = createSignal<{ text: string; sessionIds: string[] } | null>(null);
  let undoTimer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(undoTimer));

  // The rows leave with the focus in them, so it goes to the one that takes their place.
  const nextTo = (sessionIds: string[]) => {
    const rows = [...document.querySelectorAll<HTMLElement>(".session-scroll .session-row[data-session]")];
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
      return [];
    }
  };

  const archive = async (session: SessionSummary) => {
    const sessionIds = await move("session.archive", [session.id]);
    if (!sessionIds.length) return;
    setUndoable({ text: archivedText([session]), sessionIds });
    clearTimeout(undoTimer);
    undoTimer = setTimeout(() => setUndoable(null), UNDO_FOR);
  };

  const undo = () => {
    const last = undoable();
    setUndoable(null);
    if (last) void move("session.unarchive", last.sessionIds);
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
    icon: icon("M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.7 9h5.6l.7-9"),
    shortcut: "Shift+Del",
    danger: true,
    disabledReason: running(session) ? WAIT : undefined,
    run: () => void remove(session),
  });

  const archivedActions = (session: SessionSummary): MenuAction[] => [
    {
      label: "Bring back",
      icon: icon("M3 6.5h7a3 3 0 0 1 0 6H7M5.5 4 3 6.5 5.5 9"),
      run: () => void move("session.unarchive", [session.id]),
    },
    renameAction(session),
    deleteAction(session),
  ];

  const actions = (session: SessionSummary): MenuAction[] => [
    {
      label: session.pinned ? "Unpin" : "Pin",
      icon: icon("M6 2.5h4l-.5 4 2.5 2.5H4L6.5 6.5zM8 9v4.5"),
      run: () => void togglePin(session),
    },
    renameAction(session),
    {
      label: session.unread ? "Mark as read" : "Mark as unread",
      icon: icon("M3 3h10a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1H8l-3 2.5v-2.5H3a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"),
      run: () => void toggleUnread(session),
    },
    ...(session.folder && sessionPulls.unreachable() !== "signedOut" ? pullActions(session) : []),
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
      label: "Remove from Tenhand",
      icon: icon("M4 4l8 8M12 4l-8 8"),
      danger: true,
      disabledReason: liveSessions().some((session) => running(session) && projectKey(session.folder) === project.key)
        ? WAIT
        : undefined,
      run: () => void removeProject(project),
    },
  ];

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
    if (row) openAt(sessionMenu(session), row, e);
  };

  const onRowKeyDown = (session: SessionSummary, e: KeyboardEvent) => {
    if (e.key === "F2") startRename(session);
    else if (e.key === "Delete" && !running(session)) {
      if (e.shiftKey) void remove(session);
      else if (!session.archivedAt) void archive(session);
    } else return;
    e.preventDefault();
  };

  const Row = (props: { session: SessionSummary; pin?: boolean; subs?: SessionSummary[] }) => {
    const session = () => props.session;
    const groups = createMemo(() =>
      props.pin ? [] : pullGroups(session(), props.subs ?? [], collapsed.has(session().id), sessionPulls.of),
    );
    const pulls = createMemo(() => pullsIn(groups()));
    return (
      <li
        class="session-item"
        classList={{
          "menu-open": isMenuOpen(`session:${session().id}`),
          pin: props.pin,
          parent: !!props.subs?.length,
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
              classList={{ unread: unread(session(), props.subs) }}
              data-session={session().id}
              aria-current={session().id === current.id() && !current.onPage() ? "true" : undefined}
              data-tip-cut=".session-title"
              data-tip={sessionTitle(session())}
              onClick={() => current.open(session().id)}
              onDblClick={() => startRename(session())}
              onKeyDown={(e) => onRowKeyDown(session(), e)}
            >
              <Switch fallback={<span class="session-glyph" aria-hidden="true" />}>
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
              <Show when={drafts.get(session().id) && session().id !== current.id() && !needsYou(session())}>
                <span class="session-draft">Draft</span>
              </Show>
              <Show when={needsYou(session())}>
                <span class="session-needs">Needs you</span>
              </Show>
              <Show when={!needsYou(session()) && waitNote(runs.get(session().id)?.wait)}>
                {(note) => <span class="session-wait">{note()}</span>}
              </Show>
              <Show when={didFail(session()) && !props.pin}>
                <span class="session-failed">Failed</span>
              </Show>
              <Show when={session().archivedAt}>
                {(at) => <span class="session-archived-on">{archivedOn(at(), now())}</span>}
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
        <Show when={editing() !== session().id && !props.pin}>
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
        <Show when={editing() !== session().id && props.subs?.length}>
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
      <Show when={props.subs.length && !collapsed.has(props.session.id)}>
        <li class="session-subs">
          <ul aria-label={`Subsessions of ${sessionTitle(props.session)}`}>
            <For each={props.subs}>{(session) => <Row session={session} />}</For>
          </ul>
        </li>
      </Show>
    </>
  );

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
                {needsYou(session) ? "Needs you" : isPaused(runs.get(session.id)) ? "Waiting" : "Running"} in{" "}
                {sessionPlace(session)}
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
              <div class="session-scroll">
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
                      <For each={tree().tops}>
                        {(session) => <Family session={session} subs={tree().subs.get(session.id) ?? []} />}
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
                          <span class="session-group-count">{group.project.sessions.length}</span>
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
