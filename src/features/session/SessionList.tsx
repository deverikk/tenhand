import { createResource, createSignal, For, onCleanup, Show } from "solid-js";
import { events, executeCommand } from "../../core";
import { current } from "./current";
import { sessionPlace, sessionTitle, timeAgo, type SessionSummary } from "./history";
import { SessionMenu, type MenuAction } from "./SessionMenu";
import { SearchResults } from "./SessionSearch";
import "./SessionList.css";

interface OpenMenu {
  session: SessionSummary;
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
  const searching = () => query().trim().length > 0;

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
  const running = (session: SessionSummary) => current.busy() && session.id === current.id();
  const blocked = (session: SessionSummary) => current.busy() && session.id !== current.id();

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

  const actions = (session: SessionSummary): MenuAction[] => [
    { label: "Rename", disabledReason: running(session) ? WAIT : undefined, run: () => startRename(session) },
    { label: session.pinned ? "Unpin" : "Pin to top", run: () => void togglePin(session) },
    {
      label: "Delete…",
      danger: true,
      disabledReason: running(session) ? WAIT : undefined,
      run: () => void remove(session),
    },
  ];

  const closeMenu = (refocus: boolean) => {
    const open = menu();
    setMenu(null);
    if (refocus) open?.returnTo.focus();
  };

  const openBelow = (session: SessionSummary, button: HTMLElement) => {
    if (menu()?.session.id === session.id) return closeMenu(false);
    const box = button.getBoundingClientRect();
    setMenu({ session, at: { x: box.left, y: box.bottom + 4 }, returnTo: button, trigger: button });
  };

  const onContextMenu = (session: SessionSummary, e: MouseEvent) => {
    e.preventDefault();
    const row = (e.currentTarget as HTMLElement).querySelector<HTMLElement>(".session-row");
    if (!row) return;
    const fromKeyboard = e.clientX === 0 && e.clientY === 0;
    const box = row.getBoundingClientRect();
    setMenu({
      session,
      at: fromKeyboard ? { x: box.left, y: box.bottom } : { x: e.clientX, y: e.clientY },
      returnTo: row,
    });
  };

  const onRowKeyDown = (session: SessionSummary, e: KeyboardEvent) => {
    if (e.key === "F2") startRename(session);
    else if (e.key === "Delete" && !running(session)) void remove(session);
    else return;
    e.preventDefault();
  };

  const Row = (props: { session: SessionSummary }) => {
    const session = () => props.session;
    return (
      <li
        class="session-item"
        classList={{ "menu-open": menu()?.session.id === session().id }}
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
              title={blocked(session()) ? WAIT : undefined}
              onClick={() => current.open(session().id)}
              onDblClick={() => startRename(session())}
              onKeyDown={(e) => onRowKeyDown(session(), e)}
            >
              <span class="session-title">{sessionTitle(session())}</span>
              <span class="session-meta">
                {sessionPlace(session())} · {timeAgo(session().updatedAt, now())}
                <Show when={session().outcome === "failed"}>
                  {" · "}
                  <span class="session-failed">Failed</span>
                </Show>
              </span>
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
        <Show when={editing() !== session().id}>
          <button
            type="button"
            class="session-more"
            tabindex="-1"
            aria-label={`More actions for ${sessionTitle(session())}`}
            aria-haspopup="menu"
            aria-expanded={menu()?.session.id === session().id}
            title="More actions"
            onClick={(e) => openBelow(session(), e.currentTarget)}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M3.5 8h.01M8 8h.01M12.5 8h.01" />
            </svg>
          </button>
        </Show>
      </li>
    );
  };

  return (
    <nav class="session-list" aria-label="Sessions">
      <div class="session-list-head">
        <h2>Sessions</h2>
        <button
          type="button"
          class="session-new"
          aria-label="New session"
          title={current.busy() ? WAIT : "New session"}
          disabled={current.busy()}
          onClick={() => current.startNew()}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M8 3v10M3 8h10" />
          </svg>
        </button>
      </div>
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
          onInput={(e) => setQuery(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key !== "Escape" || !query()) return;
            setQuery("");
            e.preventDefault();
          }}
        />
      </div>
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
                <h3 class="session-group">Pinned</h3>
                <ul>
                  <For each={pinned()}>{(session) => <Row session={session} />}</For>
                </ul>
                <Show when={recent().length}>
                  <h3 class="session-group">Recent</h3>
                </Show>
              </Show>
              <ul>
                <For each={recent()}>{(session) => <Row session={session} />}</For>
              </ul>
            </div>
          </Show>
        </Show>
      </Show>
      <Show when={menu()}>
        {(open) => (
          <SessionMenu
            label={`Actions for ${sessionTitle(open().session)}`}
            at={open().at}
            trigger={open().trigger}
            actions={actions(open().session)}
            onClose={closeMenu}
          />
        )}
      </Show>
    </nav>
  );
}
