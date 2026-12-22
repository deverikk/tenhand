import { invoke } from "@tauri-apps/api/core";
import { createEffect, createResource, createSignal, on, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import "../../ui/Confirm.css";
import { board, type Card } from "./cards";
import { BranchIcon } from "./icons";
import { withFixes } from "./issue";
import {
  draftPullDescription,
  fromCard,
  openingPull,
  pushHint,
  setOpeningPull,
  type OpenedPull,
  type PullPlan,
  type PullRequest,
} from "./pull";
import "./TaskDialog.css";
import "./PullDialog.css";

export const openPullFor = (card: Card) =>
  setOpeningPull(fromCard(card, (repo, number) => board.savePull(card.id, repo, number)));

export function PullOverlay() {
  return (
    <Show when={openingPull()}>{(work) => <PullDialog work={work()} onClose={() => setOpeningPull(null)} />}</Show>
  );
}

function PullDialog(props: { work: PullRequest; onClose(): void }) {
  let titleInput!: HTMLInputElement;
  const returnTo = document.activeElement as HTMLElement | null;
  const base = props.work.base;
  const [title, setTitle] = createSignal(props.work.title);
  const [body, setBody] = createSignal("");
  const [typed, setTyped] = createSignal(false);
  const [drafting, setDrafting] = createSignal(true);
  const [draft, setDraft] = createSignal(false);
  const [opening, setOpening] = createSignal(false);
  const [error, setError] = createSignal("");
  const [plan] = createResource(() => invoke<PullPlan>("pull_plan", { path: props.work.path, base }));

  createEffect(
    on(plan, (found) => {
      if (!found) return;
      draftPullDescription(props.work, found.repo, title())
        .then((text) => !typed() && setBody(withFixes(text, props.work.issue)))
        .catch((reason: Error) => setError(reason.message ?? String(reason)))
        .finally(() => setDrafting(false));
    }),
  );
  createEffect(() => plan.error && setError(String(plan.error)));
  onMount(() => titleInput.focus());

  const close = () => {
    props.onClose();
    returnTo?.focus();
  };
  const repo = () => plan()?.repo ?? null;
  const canOpen = () => !!repo() && !!title().trim() && !opening();

  const open = async () => {
    const target = repo();
    if (!target || !canOpen()) return;
    setOpening(true);
    setError("");
    try {
      const pull = await invoke<OpenedPull>("open_pull_request", {
        path: props.work.path,
        repo: target,
        base,
        title: title().trim(),
        body: body().trim(),
        draft: draft(),
      });
      await props.work.onOpened(target, pull.number);
      close();
    } catch (reason) {
      setError(String(reason));
      setOpening(false);
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") close();
    else if (e.key === "Enter" && e.ctrlKey) void open();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <Portal>
      <div class="confirm-layer" onKeyDown={onKeyDown}>
        <div class="confirm-scrim" onPointerDown={close} />
        <div
          class="confirm task-dialog pull-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pull-dialog-title"
        >
          <h2 id="pull-dialog-title">Open a pull request</h2>
          <div class="task-fields">
            <label class="task-field">
              <span class="task-label pull-label">
                Title<span class="muted">{props.work.titleFrom}</span>
              </span>
              <input
                ref={titleInput}
                class="task-input"
                value={title()}
                onInput={(e) => setTitle(e.currentTarget.value)}
              />
            </label>
            <label class="task-field">
              <span class="task-label pull-label">
                Description<span class="muted">{drafting() ? "Claude is drafting it…" : "Drafted by Claude"}</span>
              </span>
              <textarea
                class="task-input area pull-body"
                rows={9}
                value={body()}
                placeholder={
                  drafting() ? "Reading the branch and how this repository describes its pull requests…" : ""
                }
                onInput={(e) => {
                  setTyped(true);
                  setBody(e.currentTarget.value);
                }}
              />
            </label>
            <div class="pull-row">
              <span class="pull-chip mono">
                <BranchIcon />
                {plan()?.branch ?? props.work.branch}
              </span>
              <span aria-label="into">→</span>
              <span class="pull-chip mono">{base}</span>
              <span class="board-gap" />
              <label class="pull-check">
                <input type="checkbox" checked={draft()} onChange={(e) => setDraft(e.currentTarget.checked)} />
                Draft
              </label>
            </div>
          </div>
          <Show when={error() || (plan() && !repo() && "This project has no GitHub remote named origin.")}>
            {(shown) => (
              <p class="task-error" role="alert">
                {shown()}
              </p>
            )}
          </Show>
          <div class="confirm-foot">
            <span class="pull-hint muted">{plan() ? pushHint(plan()!) : ""}</span>
            <button type="button" class="confirm-cancel" onClick={close}>
              Cancel
            </button>
            <button type="button" class="confirm-action" disabled={!canOpen()} onClick={() => void open()}>
              {opening() ? "Opening…" : plan()?.unpushed ? "Push and open" : "Open"}
            </button>
          </div>
        </div>
      </div>
    </Portal>
  );
}
