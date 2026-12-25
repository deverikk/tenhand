import { openUrl } from "@tauri-apps/plugin-opener";
import { createResource, createSignal, onCleanup, Show, type JSX } from "solid-js";
import { events, executeCommand } from "../../core";
import { sessionTitle, type SessionSummary } from "./history";
import { SessionMenu } from "./SessionMenu";
import { worktreeActions } from "./worktreeActions";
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

export interface WorktreePlace {
  path: string;
  base: string | null;
  branch: string | null;
  port: number | null;
}

export function SessionHeader(props: {
  sessionId: string;
  fallbackTitle: string;
  worktree: WorktreePlace | null;
  onError(message: string): void;
  onContinue(from: { title: string; branch: string }): void;
  /** Before the title. */
  lead?: JSX.Element;
  /** At the end of the row. */
  children?: JSX.Element;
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
    () => {
      const at = props.worktree;
      return at?.base ? { path: at.path, base: at.base, branch: at.branch } : null;
    },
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

  const branch = () => status()?.branch ?? props.worktree?.path.split(/[\\/]/).at(-1) ?? "";
  const fail = (what: string) => (error: unknown) => props.onError(`Couldn't ${what}: ${String(error)}`);

  const actions = () => {
    const worktree = props.worktree;
    return worktree
      ? worktreeActions({
          sessionId: props.sessionId,
          worktree,
          branch: status()?.branch ?? null,
          title: title() ?? props.fallbackTitle,
          onError: props.onError,
          onContinue: props.onContinue,
        })
      : [];
  };

  const openMenu = () => {
    const box = chip.getBoundingClientRect();
    setMenuAt(menuAt() ? null : { x: box.left, y: box.bottom + 6 });
  };

  return (
    <header class="session-header">
      {props.lead}
      <h2 class="session-header-title" data-tip-cut data-tip={title() ?? props.fallbackTitle}>
        {title() ?? props.fallbackTitle}
      </h2>
      <Show when={props.worktree}>
        {(worktree) => (
          <button
            type="button"
            class="header-chip"
            ref={chip}
            aria-haspopup="menu"
            aria-expanded={Boolean(menuAt())}
            aria-label={`Branch ${branch()}`}
            data-tip={worktreeTip(status() ?? null, worktree().path, worktree().base)}
            onClick={openMenu}
          >
            <BranchIcon />
            <b>{branch()}</b>
          </button>
        )}
      </Show>
      <Show when={props.worktree?.port}>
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
      {props.children}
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
