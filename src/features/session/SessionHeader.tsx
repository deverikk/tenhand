import { openUrl } from "@tauri-apps/plugin-opener";
import { createResource, createSignal, onCleanup, Show } from "solid-js";
import { events, executeCommand } from "../../core";
import { sessionTitle, type SessionSummary } from "./history";
import { SessionMenu, type MenuAction } from "./SessionMenu";
import { worktreeTip, type WorktreeStatus } from "./worktrees";
import "./SessionHeader.css";

const BranchIcon = () => (
  <svg class="header-chip-icon" viewBox="0 0 16 16" aria-hidden="true">
    <circle cx="4.5" cy="3.5" r="1.6" />
    <circle cx="4.5" cy="12.5" r="1.6" />
    <circle cx="11.5" cy="4.5" r="1.6" />
    <path d="M4.5 5.1v5.8M11.5 6.1c0 3.4-7 2.4-7 4.8" />
  </svg>
);

const icon = (d: string) => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d={d} />
  </svg>
);

export interface WorktreePlace {
  path: string;
  base: string | null;
  branch: string | null;
  port: number | null;
}

export function SessionHeader(props: {
  sessionId: string;
  fallbackTitle: string;
  worktree: WorktreePlace;
  onError(message: string): void;
  onContinue(from: { title: string; branch: string }): void;
}) {
  let chip!: HTMLButtonElement;
  const [menuAt, setMenuAt] = createSignal<{ x: number; y: number } | null>(null);

  const [title, { refetch: refetchTitle }] = createResource(
    () => props.sessionId,
    async (id) => {
      const sessions = await executeCommand<SessionSummary[]>("session.list").catch(() => []);
      const found = sessions.find((session) => session.id === id);
      return found ? sessionTitle(found) : null;
    },
  );

  const [status, { refetch: refetchStatus }] = createResource(
    () =>
      props.worktree.base && { path: props.worktree.path, base: props.worktree.base, branch: props.worktree.branch },
    (args) => executeCommand<WorktreeStatus | null>("project.worktreeStatus", args).catch(() => null),
  );

  const refresh = () => {
    void refetchTitle();
    void refetchStatus();
  };
  const off = events.on("sidecar.event", ({ payload: event }) => {
    if (event.type === "sessions.changed") refresh();
  });
  addEventListener("focus", refresh);
  onCleanup(() => {
    off.dispose();
    removeEventListener("focus", refresh);
  });

  const branch = () => status()?.branch ?? props.worktree.path.split(/[\\/]/).at(-1) ?? "";
  const fail = (what: string) => (error: unknown) => props.onError(`Couldn't ${what}: ${String(error)}`);

  const actions = (): MenuAction[] => [
    {
      label: "Review changes",
      icon: icon("M2.5 3.5h11v9h-11zM8 3.5v9"),
      run: () => void executeCommand("session.review", { sessionId: props.sessionId }).catch(fail("open the review")),
    },
    {
      label: "Open folder",
      icon: icon(
        "M2 4.5A1.5 1.5 0 0 1 3.5 3h2.6l1.5 1.5h4.9A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z",
      ),
      run: () =>
        void executeCommand("session.revealFolder", { path: props.worktree.path }).catch(fail("open the folder")),
    },
    {
      label: "Open terminal here",
      icon: icon("M2.5 3.5h11v9h-11zM5 7l2 1.5L5 10M8.5 10.5h2.5"),
      run: () =>
        void executeCommand("project.openTerminal", { path: props.worktree.path }).catch(fail("open a terminal")),
    },
    {
      label: "Continue in a new worktree",
      icon: icon("M3 8h8M8.5 4.5 12 8l-3.5 3.5"),
      disabledReason: status()?.branch ? undefined : "Couldn't read this worktree's branch",
      run: () => {
        const name = status()?.branch;
        if (name) props.onContinue({ title: title() ?? props.fallbackTitle, branch: name });
      },
    },
    {
      label: "Copy path",
      icon: icon("M5.5 5.5h7v7h-7zM3.5 10.5v-7h7"),
      run: () => void navigator.clipboard.writeText(props.worktree.path).catch(fail("copy the path")),
    },
  ];

  const openMenu = () => {
    const box = chip.getBoundingClientRect();
    setMenuAt(menuAt() ? null : { x: box.left, y: box.bottom + 6 });
  };

  return (
    <header class="session-header">
      <h2 class="session-header-title" data-tip-cut data-tip={title() ?? props.fallbackTitle}>
        {title() ?? props.fallbackTitle}
      </h2>
      <button
        type="button"
        class="header-chip"
        ref={chip}
        aria-haspopup="menu"
        aria-expanded={Boolean(menuAt())}
        aria-label={`Branch ${branch()}`}
        data-tip={worktreeTip(status() ?? null, props.worktree.path, props.worktree.base)}
        onClick={openMenu}
      >
        <BranchIcon />
        <b>{branch()}</b>
      </button>
      <Show when={props.worktree.port}>
        {(port) => (
          <button
            type="button"
            class="header-chip"
            aria-label={`Open localhost:${port()}`}
            data-tip={`Open localhost:${port()}`}
            onClick={() => void openUrl(`http://localhost:${port()}`).catch(fail("open the browser"))}
          >
            <b>{port()}</b>
          </button>
        )}
      </Show>
      <Show when={menuAt()}>
        {(at) => (
          <SessionMenu
            label="Worktree"
            at={at()}
            trigger={chip}
            actions={actions()}
            onClose={(refocus) => {
              setMenuAt(null);
              if (refocus) chip.focus();
            }}
          />
        )}
      </Show>
    </header>
  );
}
