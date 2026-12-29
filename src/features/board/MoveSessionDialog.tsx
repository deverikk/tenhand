import { createEffect, createResource, createSignal, on, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { executeCommand } from "../../core";
import { exitDialog } from "../../ui/motion";
import "../../ui/Confirm.css";
import { sessionPhaseOf, sessionTitle, sessionTurns, type SessionSummary } from "../session";
import { board } from "./cards";
import { columnTitle, type ColumnId } from "./columns";
import { columnForSession, landsIn, movingSession, setMovingSession } from "./moveSession";
import "./TaskDialog.css";
import "./PullDialog.css";

type Settle = (sessionId: string, column: ColumnId) => Promise<void>;

export function MoveSessionOverlay(props: { settle: Settle }) {
  return (
    <Show when={movingSession()} keyed>
      {(session) => (
        <MoveSessionDialog session={session} settle={props.settle} onClose={() => setMovingSession(null)} />
      )}
    </Show>
  );
}

const firstMessage = async (sessionId: string) =>
  (await sessionTurns(sessionId)).find((turn) => turn.prompt.trim())?.prompt.trim() ?? "";

function MoveSessionDialog(props: { session: SessionSummary; settle: Settle; onClose(): void }) {
  let dialog!: HTMLDivElement;
  let titleInput!: HTMLInputElement;
  const returnTo = document.activeElement as HTMLElement | null;
  const { session } = props;
  const [title, setTitle] = createSignal(sessionTitle(session));
  const [task, setTask] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal("");
  const [message] = createResource(() =>
    firstMessage(session.id).catch((reason) => {
      setError(`Couldn't read the first message: ${String(reason).replace(/^Error: /, "")}`);
      return "";
    }),
  );
  createEffect(on(message, (text) => text !== undefined && setTask((typed) => typed ?? text), { defer: true }));

  const column = () => columnForSession(sessionPhaseOf(session.id), session);
  const ready = () => !!title().trim() && !message.loading && !busy();

  onMount(() => {
    titleInput.focus();
    titleInput.select();
  });

  const close = () => {
    if (busy()) return;
    props.onClose();
    returnTo?.focus();
  };

  const move = async () => {
    if (!ready() || !session.folder) return;
    setBusy(true);
    setError("");
    try {
      await board.addSession(session.id, title(), task() ?? "", landsIn(column()));
    } catch (reason) {
      setError(String(reason));
      setBusy(false);
      return;
    }
    props.onClose();
    try {
      await executeCommand("board.showProject", { path: session.folder });
      await board.refresh();
      await props.settle(session.id, column());
    } catch (reason) {
      board.setFailure(String(reason));
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") close();
    else if (e.key === "Enter" && (e.ctrlKey || e.target === titleInput)) void move();
    else if (e.key === "Tab") {
      const stops = [...dialog.querySelectorAll<HTMLElement>(":is(input, textarea, button):not(:disabled)")];
      const index = stops.indexOf(document.activeElement as HTMLElement);
      stops[(index + (e.shiftKey ? -1 : 1) + stops.length) % stops.length]?.focus();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <Portal>
      <div class="confirm-layer" ref={exitDialog} onKeyDown={onKeyDown}>
        <div class="confirm-scrim" onPointerDown={close} />
        <div
          class="confirm task-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="move-session-title"
          ref={dialog}
        >
          <h2 id="move-session-title">Move to board</h2>
          <div class="task-fields">
            <label class="task-field">
              <span class="task-label">Title</span>
              <input
                ref={titleInput}
                class="task-input"
                value={title()}
                onInput={(e) => setTitle(e.currentTarget.value)}
              />
            </label>
            <label class="task-field">
              <span class="task-label pull-label">
                Task<span class="muted">From your first message</span>
              </span>
              <textarea
                class="task-input area"
                rows={5}
                placeholder={message.loading ? "Reading the session…" : ""}
                value={task() ?? ""}
                onInput={(e) => setTask(e.currentTarget.value)}
              />
            </label>
          </div>
          <Show when={error()}>
            <p class="task-error" role="alert">
              {error()}
            </p>
          </Show>
          <div class="confirm-foot">
            <span class="pull-hint muted">
              Goes to {columnTitle(column())}
              <Show when={session.branch}>
                {" on "}
                <span class="mono">{session.branch}</span>
              </Show>
            </span>
            <button type="button" class="confirm-cancel" disabled={busy()} onClick={close}>
              Cancel
            </button>
            <button type="button" class="confirm-action" disabled={!ready()} onClick={() => void move()}>
              {busy() ? "Moving…" : "Move to board"}
            </button>
          </div>
        </div>
      </div>
    </Portal>
  );
}
