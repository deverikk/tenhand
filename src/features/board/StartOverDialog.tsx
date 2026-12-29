import { invoke } from "@tauri-apps/api/core";
import { createResource, createSignal, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { activePage } from "../../core";
import { exitDialog } from "../../ui/motion";
import "../../ui/Confirm.css";
import { board, type Card } from "./cards";
import { savedNotes } from "./notes";
import { setStartingOver, startingOver, startOver, stillWorking } from "./startOver";
import { TaskDialog } from "./TaskDialog";
import "./StartPopover.css";
import "./TaskDialog.css";

export function StartOverOverlay() {
  const [editing, setEditing] = createSignal(false);
  const latest = (card: Card) => board.cards().find((other) => other.id === card.id) ?? card;
  return (
    <Show when={startingOver()}>
      {(card) => (
        <Show
          when={editing()}
          fallback={
            <StartOverDialog
              card={latest(card())}
              onEdit={() => setEditing(true)}
              onClose={() => setStartingOver(null)}
            />
          }
        >
          <TaskDialog card={latest(card())} startsOver onClose={() => setEditing(false)} />
        </Show>
      )}
    </Show>
  );
}

const files = (count: number) => `${count} changed ${count === 1 ? "file" : "files"}`;

function StartOverDialog(props: { card: Card; onEdit(): void; onClose(): void }) {
  let dialog!: HTMLDivElement;
  let cancel!: HTMLButtonElement;
  const returnTo = document.activeElement as HTMLElement | null;
  const { card } = props;
  const [keep, setKeep] = createSignal(true);
  const [tellNotes, setTellNotes] = createSignal(true);
  const [closePull, setClosePull] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal("");
  const [changed] = createResource(() =>
    board.refreshFiles(card.id).then(
      (now) => now.filesChanged,
      () => null,
    ),
  );
  const [copy] = createResource(() =>
    invoke<string>("branch_copy_name", { repo: board.project(), branch: card.branch }).catch((reason) => {
      setError(String(reason));
      return null;
    }),
  );
  const working = () => stillWorking(card);
  // An agent at work may still write its first file.
  const hasWork = () => changed() !== 0 || working();
  const ready = () => !changed.loading && !copy.loading && !busy() && (!!copy() || !keep());

  const lost = () => {
    const count = changed();
    if (!hasWork()) return "It hasn't changed any files.";
    const what = count ? `its ${files(count)}` : "everything it changed";
    return keep()
      ? `Its worktree is thrown away; ${what} stay${count === 1 || !count ? "s" : ""} only in the copy.`
      : `Its worktree and branch are thrown away, with ${what}. This can't be undone.`;
  };

  const close = () => {
    if (busy()) return;
    props.onClose();
    returnTo?.focus();
  };
  const start = async () => {
    if (!ready()) return;
    setBusy(true);
    setError("");
    try {
      await startOver(props.card, {
        copy: keep() && hasWork() ? (copy() ?? null) : null,
        tellNotes: tellNotes(),
        closePull: closePull(),
      });
      props.onClose();
      activePage.set("board");
    } catch (reason) {
      setBusy(false);
      setError(String(reason).replace(/^Error: /, ""));
      // Once it's back in Backlog there is nothing left to start over.
      const now = board.cards().find((other) => other.id === card.id);
      if (now && !now.sessionId) {
        props.onClose();
        activePage.set("board");
        board.setFailure(String(reason).replace(/^Error: /, ""));
      }
    }
  };

  onMount(() => cancel.focus());

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") close();
    else if (e.key === "Tab") {
      const stops = [...dialog.querySelectorAll<HTMLElement>("input:not(:disabled), button:not(:disabled)")];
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
          class="confirm start-over"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="start-over-title"
          aria-describedby="start-over-body"
          ref={dialog}
        >
          <h2 id="start-over-title">Start “{card.title}” over?</h2>
          <p id="start-over-body">
            <Show when={working()}>The agent is still working and is stopped first. </Show>
            {working() ? "Then it" : "The agent"} begins again from {card.base ?? "your current branch"}, with the same
            task. This conversation is archived, and anything you asked for later in it isn't passed on. {lost()}
          </p>
          <div class="start-over-options">
            <Show when={hasWork()}>
              <label class="board-tick">
                <input type="checkbox" checked={keep()} onChange={(e) => setKeep(e.currentTarget.checked)} />
                <span>
                  Keep a copy of the branch
                  <small>
                    <span class="mono">{copy() ?? "…"}</span>, without the files Git ignores
                  </small>
                </span>
              </label>
            </Show>
            <Show when={savedNotes(card).length}>
              <label class="board-tick">
                <input type="checkbox" checked={tellNotes()} onChange={(e) => setTellNotes(e.currentTarget.checked)} />
                <span>
                  Tell it what went wrong<small>Adds your notes to the task</small>
                </span>
              </label>
            </Show>
            <Show when={card.pullRepo && card.pullNumber !== null}>
              <label class="board-tick">
                <input type="checkbox" checked={closePull()} onChange={(e) => setClosePull(e.currentTarget.checked)} />
                <span>
                  Close pull request #{card.pullNumber}
                  <small>On GitHub</small>
                </span>
              </label>
            </Show>
          </div>
          <Show when={error()}>
            <p class="task-error" role="alert">
              {error()}
            </p>
          </Show>
          <div class="confirm-foot">
            <button type="button" class="task-more-toggle" disabled={busy()} onClick={() => props.onEdit()}>
              Edit task first
            </button>
            <button type="button" class="confirm-cancel" ref={cancel} disabled={busy()} onClick={close}>
              Cancel
            </button>
            <button type="button" class="confirm-action danger" disabled={!ready()} onClick={() => void start()}>
              {busy() ? "Starting over…" : "Start over"}
            </button>
          </div>
        </div>
      </div>
    </Portal>
  );
}
