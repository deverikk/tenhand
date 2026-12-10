import { createEffect, createResource, createSignal, For, Match, on, onCleanup, Show, Switch, untrack } from "solid-js";
import { events, executeCommand } from "../../core";
import { current } from "./current";
import { currentProject } from "./folderState";
import { sessionPlace, sessionTitle, timeAgo, type SessionSummary } from "./history";
import { SessionMenu, type MenuAction } from "./SessionMenu";
import { groupProjects, loadOpenProjects, projectKey, saveOpenProjects, type Project } from "./projects";
import { SearchResults } from "./SessionSearch";
import { Spinner } from "../../ui/Spinner";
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

export function SessionList() {
  const [sessions, { refetch, mutate }] = createResource(() => executeCommand<SessionSummary[]>("session.list"));
  const [now, setNow] = createSignal(Date.now());
  const [menu, setMenu] = createSignal<OpenMenu | null>(null);
  const [editing, setEditing] = createSignal<string | null>(null);
  const [problem, setProblem] = createSignal<string | null>(null);
  const [query, setQuery] = createSignal("");
  const [searchOpen, setSearchOpen] = createSignal(false);
  const [openKeys, setOpenKeys] = createSignal(loadOpenProjects());
  const searching = () => query().trim().length > 0;
  let searchButton: HTMLButtonElement | undefined;

  const clock = setInterval(() => setNow(Date.now()), 30_000);
  const sub = events.on("sidecar.event", ({ payload: event }) => {
    if (event.type === "sessions.changed") void refetch();
    if (event.type !== "error" || typeof event.payload.command !== "object") return;
    const { type } = event.payload.command;
    if (type === "session.rename" || type === "session.delete") {
      setProblem(`Couldn't update Claude Code's transcript: ${event.payload.message}`);
    }
  });
  onCleanup(() => {
    clearInterval(clock);
    sub.dispose();
  });

  const pinned = () => sessions.latest?.filter((session) => session.pinned) ?? [];
  const recent = () => sessions.latest?.filter((session) => !session.pinned) ?? [];
  const projects = () => groupProjects(recent());
  const shownKeys = () =>
    openKeys() ??
    projects()
      .slice(0, 1)
      .map((project) => project.key);
  const isOpen = (project: Project) => shownKeys().includes(project.key);
  const setOpen = (key: string, open: boolean) => {
    const keys = shownKeys().filter((item) => item !== key);
    const next = open ? [...keys, key] : keys;
    setOpenKeys(next);
    saveOpenProjects(next);
  };

  let revealedLastProject = false;
  createEffect(() => {
    if (revealedLastProject || !sessions.latest) return;
    revealedLastProject = true;
    const key = projectKey(untrack(currentProject.folder));
    if (!untrack(projects).some((project) => project.key === key)) return;
    if (!untrack(shownKeys).includes(key)) setOpen(key, true);
    requestAnimationFrame(() =>
      document.querySelector(`.project[data-project="${CSS.escape(key)}"]`)?.scrollIntoView({ block: "nearest" }),
    );
  });

  createEffect(
    on(current.id, (id) => {
      const session = untrack(() => sessions.latest?.find((item) => item.id === id && !item.pinned));
      if (session && !untrack(shownKeys).includes(projectKey(session.folder)))
        setOpen(projectKey(session.folder), true);
    }),
  );

  const closeSearch = () => {
    setQuery("");
    setSearchOpen(false);
    searchButton?.focus();
  };
  const running = (session: SessionSummary) => current.busy() && session.id === current.id();
  const blocked = (session: SessionSummary) => current.busy() && session.id !== current.id();
  const didFail = (session: SessionSummary) => session.outcome === "failed" && !running(session);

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

  const remove = (session: SessionSummary) => executeCommand("session.delete", { session }).catch(failed);

  const icon = (path: string) => (
    <svg viewBox="0 0 16 16">
      <path d={path} />
    </svg>
  );

  const actions = (session: SessionSummary): MenuAction[] => [
    {
      label: session.pinned ? "Unpin" : "Pin",
      icon: icon("M6 2.5h4l-.5 4 2.5 2.5H4L6.5 6.5zM8 9v4.5"),
      run: () => void togglePin(session),
    },
    {
      label: "Rename",
      icon: icon("M10.5 2.5l3 3-8 8h-3v-3z"),
      shortcut: "F2",
      disabledReason: running(session) ? WAIT : undefined,
      run: () => startRename(session),
    },
    {
      label: "Delete…",
      icon: icon("M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.7 9h5.6l.7-9"),
      shortcut: "Del",
      danger: true,
      disabledReason: running(session) ? WAIT : undefined,
      run: () => void remove(session),
    },
  ];

  const hasRunning = (project: Project) => project.sessions.some(running);

  const removeProject = async (project: Project) => {
    if (!project.path || hasRunning(project)) return;
    try {
      await executeCommand("project.remove", { path: project.path });
      if (project.sessions.some((session) => session.id === current.id())) current.startNew();
      mutate((list) => list?.filter((session) => projectKey(session.folder) !== project.key));
      await refetch();
    } catch (error) {
      failed(error);
    }
  };

  const projectActions = (project: Project): MenuAction[] => [
    {
      label: "Remove",
      icon: icon("M4 4l8 8M12 4l-8 8"),
      danger: true,
      disabledReason: hasRunning(project) ? WAIT : undefined,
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
    actions: actions(session),
  });

  const projectMenu = (project: Project) => ({
    id: `project:${project.key}`,
    label: `Actions for ${project.name}`,
    actions: projectActions(project),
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

  const onContextMenu = (session: SessionSummary, e: MouseEvent) => {
    const row = (e.currentTarget as HTMLElement).querySelector<HTMLElement>(".session-row");
    if (row) openAt(sessionMenu(session), row, e);
  };

  const onRowKeyDown = (session: SessionSummary, e: KeyboardEvent) => {
    if (e.key === "F2") startRename(session);
    else if (e.key === "Delete" && !running(session)) void remove(session);
    else return;
    e.preventDefault();
  };

  const Row = (props: { session: SessionSummary; pin?: boolean }) => {
    const session = () => props.session;
    return (
      <li
        class="session-item"
        classList={{ "menu-open": isMenuOpen(`session:${session().id}`), pin: props.pin }}
        onContextMenu={(e) => onContextMenu(session(), e)}
      >
        <Show
          when={editing() === session().id}
          fallback={
            <button
              type="button"
              class="session-row"
              data-session={session().id}
              aria-current={session().id === current.id() ? "true" : undefined}
              disabled={blocked(session())}
              title={blocked(session()) ? WAIT : `${sessionPlace(session())} · ${timeAgo(session().updatedAt, now())}`}
              onClick={() => current.open(session().id)}
              onDblClick={() => startRename(session())}
              onKeyDown={(e) => onRowKeyDown(session(), e)}
            >
              <Switch fallback={<span class="session-glyph" aria-hidden="true" />}>
                <Match when={running(session())}>
                  <Spinner />
                </Match>
                <Match when={didFail(session())}>
                  <span class="session-glyph failed" aria-hidden="true" />
                </Match>
                <Match when={props.pin}>
                  <svg class="session-pin" viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M6 2.5h4l-.5 4 2.5 2.5H4L6.5 6.5zM8 9v4.5" />
                  </svg>
                </Match>
              </Switch>
              <span class="session-title">{sessionTitle(session())}</span>
              <Show when={didFail(session()) && !props.pin}>
                <span class="session-failed">Failed</span>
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
        <Show when={editing() !== session().id && !props.pin}>
          <button
            type="button"
            class="session-more"
            tabindex="-1"
            aria-label={`More actions for ${sessionTitle(session())}`}
            aria-haspopup="menu"
            aria-expanded={isMenuOpen(`session:${session().id}`)}
            title="More actions"
            onClick={(e) => openBelow(sessionMenu(session()), e.currentTarget)}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M3.5 8h.01M8 8h.01M12.5 8h.01" />
            </svg>
          </button>
        </Show>
      </li>
    );
  };

  const ProjectCard = (props: { project: Project }) => {
    const project = () => props.project;
    const listId = () => `project-${project().key || "none"}`;
    const count = () => `${project().sessions.length} ${project().sessions.length === 1 ? "session" : "sessions"}`;
    return (
      <section
        class="project"
        data-project={project().key}
        classList={{ open: isOpen(project()), "menu-open": isMenuOpen(`project:${project().key}`) }}
      >
        <div
          class="project-top"
          onContextMenu={(e) => {
            if (!project().path) return;
            const head = e.currentTarget.querySelector<HTMLElement>(".project-head");
            if (head) openAt(projectMenu(project()), head, e);
          }}
        >
          <button
            type="button"
            class="project-head"
            aria-expanded={isOpen(project())}
            aria-controls={listId()}
            title={project().path ?? undefined}
            onClick={() => {
              if (!isOpen(project())) currentProject.set(project().path ?? "");
              setOpen(project().key, !isOpen(project()));
            }}
          >
            <span class="project-tile" data-tone={project().tone} aria-hidden="true">
              {project().initials}
            </span>
            <span class="project-name">
              <b>{project().name}</b>
              <span>{project().parent ? `${project().parent} · ${count()}` : count()}</span>
            </span>
            <Show when={!isOpen(project()) && hasRunning(project())}>
              <Spinner />
            </Show>
            <svg class="project-chevron" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M6 4l4 4-4 4" />
            </svg>
          </button>
          <Show when={project().path}>
            <button
              type="button"
              class="project-more"
              tabindex="-1"
              aria-label={`More actions for ${project().name}`}
              aria-haspopup="menu"
              aria-expanded={isMenuOpen(`project:${project().key}`)}
              title="More actions"
              onClick={(e) => openBelow(projectMenu(project()), e.currentTarget)}
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M3.5 8h.01M8 8h.01M12.5 8h.01" />
              </svg>
            </button>
          </Show>
        </div>
        <Show when={isOpen(project())}>
          <ul id={listId()} aria-label={project().name}>
            <For each={project().sessions}>{(session) => <Row session={session} />}</For>
          </ul>
        </Show>
      </section>
    );
  };

  return (
    <nav class="session-list" aria-label="Sessions">
      <div class="session-list-head">
        <h2>Sessions</h2>
        <button
          type="button"
          class="session-icon-button"
          aria-label="Search sessions"
          aria-expanded={searchOpen() || !!query()}
          title="Search sessions"
          ref={searchButton}
          onClick={() => (searchOpen() || query() ? closeSearch() : setSearchOpen(true))}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M7 11.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zM10.5 10.5 13.5 13.5" />
          </svg>
        </button>
        <button
          type="button"
          class="session-new"
          title={current.busy() ? WAIT : "New session"}
          disabled={current.busy()}
          onClick={() => current.startNew()}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M8 3v10M3 8h10" />
          </svg>
          New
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
            placeholder="Search sessions"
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
      <Show when={!searching()} fallback={<SearchResults query={query().trim()} now={now()} wait={WAIT} />}>
        <Show when={!sessions.error} fallback={<p class="session-list-note">{String(sessions.error)}</p>}>
          <Show
            when={sessions.latest?.length}
            fallback={
              <Show when={sessions.state === "ready"}>
                <p class="session-list-note">Your sessions will show up here.</p>
              </Show>
            }
          >
            <div class="session-scroll">
              <Show when={pinned().length}>
                <ul class="session-pins" aria-label="Pinned">
                  <For each={pinned()}>{(session) => <Row session={session} pin />}</For>
                </ul>
              </Show>
              <For each={projects()}>{(project) => <ProjectCard project={project} />}</For>
            </div>
          </Show>
        </Show>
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
