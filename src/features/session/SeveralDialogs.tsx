import { createResource, createSignal, For, onCleanup, onMount, Show, type JSX } from "solid-js";
import { Portal } from "solid-js/web";
import { executeCommand } from "../../core";
import { exitDialog } from "../../ui/motion";
import type { SessionSummary } from "./history";
import { busyBody, countText, namedSessions, worktreesOf, type WorktreeToRemove } from "./severalSessions";
import type { ListedWorktree } from "./worktrees";
import "../../ui/Confirm.css";
import "./SeveralDialogs.css";

function Dialog(props: { title: string; onCancel(): void; children: JSX.Element }) {
  let dialog!: HTMLDivElement;
  const returnTo = document.activeElement as HTMLElement | null;
  onMount(() => dialog.querySelector<HTMLElement>("[data-first]")?.focus());
  onCleanup(() => returnTo?.isConnected && returnTo.focus());

  const onKeyDown = (e: KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      props.onCancel();
    } else if (e.key === "Tab") {
      const stops = [...dialog.querySelectorAll<HTMLElement>("button, input:not(:disabled)")];
      const index = stops.indexOf(document.activeElement as HTMLElement);
      e.preventDefault();
      stops[(index + (e.shiftKey ? -1 : 1) + stops.length) % stops.length]?.focus();
    }
  };

  return (
    <Portal>
      <div class="confirm-layer" ref={exitDialog} onKeyDown={onKeyDown}>
        <div class="confirm-scrim" onPointerDown={() => props.onCancel()} />
        <div class="confirm" role="alertdialog" aria-modal="true" aria-labelledby="several-title" ref={dialog}>
          <h2 id="several-title">{props.title}</h2>
          {props.children}
        </div>
      </div>
    </Portal>
  );
}

export function ArchiveBusyDialog(props: {
  sessions: SessionSummary[];
  busy: SessionSummary[];
  onArchive(stop: boolean): void;
  onCancel(): void;
}) {
  return (
    <Dialog title={`Archive ${countText(props.sessions.length)}?`} onCancel={props.onCancel}>
      <p>{busyBody(props.busy)}</p>
      <div class="confirm-foot">
        <button type="button" class="several-quiet" onClick={() => props.onCancel()}>
          Cancel
        </button>
        <button type="button" class="confirm-cancel" onClick={() => props.onArchive(true)}>
          {props.busy.length === 1 ? "Stop it too" : "Stop them too"}
        </button>
        <button type="button" class="confirm-action" data-first onClick={() => props.onArchive(false)}>
          Archive other {props.sessions.length - props.busy.length}
        </button>
      </div>
    </Dialog>
  );
}

export function DeleteSeveralDialog(props: {
  sessions: SessionSummary[];
  all: SessionSummary[];
  /** Selected too, but still working. */
  busy: number;
  onDelete(worktrees: WorktreeToRemove[]): void;
  onCancel(): void;
}) {
  const [also, setAlso] = createSignal(false);
  const [trees] = createResource(async () => {
    const repos = [...new Set(props.sessions.flatMap(({ worktree, folder }) => (worktree && folder ? [folder] : [])))];
    const lists = repos.map((repo) =>
      executeCommand<ListedWorktree[]>("project.listWorktrees", { repo }).catch((): ListedWorktree[] => []),
    );
    return new Map((await Promise.all(lists)).map((list, index) => [repos[index], list]));
  });
  const worktrees = () => worktreesOf(props.sessions, props.all, trees() ?? new Map());
  const named = () => namedSessions(props.sessions);

  return (
    <Dialog title={`Delete ${countText(props.sessions.length)}?`} onCancel={props.onCancel}>
      <ul class="several-names">
        <For each={named().names}>{(name) => <li>{name}</li>}</For>
        <Show when={named().more}>{(more) => <li class="several-more">and {more()} more</li>}</Show>
      </ul>
      <p>Their conversations are deleted for good, here and in Claude Code.</p>
      <Show when={props.busy}>
        {(busy) => (
          <p>{busy() === 1 ? "1 is still working, so it stays." : `${busy()} are still working, so they stay.`}</p>
        )}
      </Show>
      <Show when={worktrees().count}>
        <label class="several-worktrees" classList={{ off: !worktrees().removable.length }}>
          <input
            type="checkbox"
            checked={also()}
            disabled={!worktrees().removable.length}
            onChange={(e) => setAlso(e.currentTarget.checked)}
          />
          <span>
            <b>
              {worktrees().count === 1
                ? "Also remove the worktree"
                : `Also remove their ${worktrees().count} worktrees`}
            </b>
            <Show when={worktrees().stays}>{(reason) => <span>{reason()}</span>}</Show>
          </span>
        </label>
      </Show>
      <div class="confirm-foot">
        <button type="button" class="several-quiet" data-first onClick={() => props.onCancel()}>
          Cancel
        </button>
        <button
          type="button"
          class="confirm-action danger"
          onClick={() => props.onDelete(also() ? worktrees().removable : [])}
        >
          Delete {props.sessions.length}
        </button>
      </div>
    </Dialog>
  );
}
