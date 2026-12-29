import { invoke } from "@tauri-apps/api/core";
import { createEffect, createResource, createSignal, on, onCleanup, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { SelectMenu } from "../../ui/SelectMenu";
import { exitDialog } from "../../ui/motion";
import "../../ui/Confirm.css";
import { PostsAs } from "../session/PostsAs";
import { board, type Card } from "./cards";
import { DraftOffer } from "./DraftOffer";
import { BranchIcon } from "./icons";
import { withFixes } from "./issue";
import {
  draftPullDescription,
  FILL_IN,
  fillHint,
  fromCard,
  nextToFill,
  openingPull,
  partsToFill,
  pushHint,
  setOpeningPull,
  type OpenedPull,
  type PullPlan,
  type PullRequest,
  type Template,
} from "./pull";
import "./TaskDialog.css";
import "./PullDialog.css";

const NO_TEMPLATE = "";

export const openPullFor = (card: Card) =>
  setOpeningPull(fromCard(card, (repo, number) => board.savePull(card.id, repo, number)));

export function PullOverlay() {
  return (
    <Show when={openingPull()}>{(work) => <PullDialog work={work()} onClose={() => setOpeningPull(null)} />}</Show>
  );
}

function PullDialog(props: { work: PullRequest; onClose(): void }) {
  let titleInput!: HTMLInputElement;
  let bodyInput!: HTMLTextAreaElement;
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

  const [templates, setTemplates] = createSignal<Template[]>([]);
  const [chosen, setChosen] = createSignal(NO_TEMPLATE);
  const [offer, setOffer] = createSignal<string>();
  let draftNumber = 0;
  onCleanup(() => draftNumber++);

  const writeDraft = async () => {
    const mine = ++draftNumber;
    const template = templates().find((one) => one.name === chosen());
    setDrafting(true);
    setError("");
    setOffer(undefined);
    try {
      const text = await draftPullDescription(props.work, plan()?.repo ?? null, title(), template?.body);
      if (mine !== draftNumber) return;
      const whole = withFixes(text, props.work.issue);
      if (typed() && body().trim()) setOffer(whole);
      else setBody(whole);
    } catch (reason) {
      if (mine !== draftNumber) return;
      setError(reason instanceof Error ? reason.message : String(reason));
      if (template && !typed()) setBody(withFixes(template.body, props.work.issue));
    } finally {
      if (mine === draftNumber) setDrafting(false);
    }
  };

  createEffect(
    on(plan, async (found) => {
      if (!found) return;
      const listed = await invoke<Template[]>("pull_templates", {
        path: props.work.path,
        base,
        repo: found.repo,
      }).catch((reason) => {
        console.error("[board] could not read the pull request templates", reason);
        return [];
      });
      if (draftNumber) return;
      setTemplates(listed);
      setChosen(listed[0]?.name ?? NO_TEMPLATE);
      void writeDraft();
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

  const showNextToFill = () => {
    const at = nextToFill(body(), bodyInput.selectionEnd);
    bodyInput.focus();
    bodyInput.setSelectionRange(at, at + FILL_IN.length);
    const line = body().slice(0, at).split("\n").length;
    bodyInput.scrollTop = (bodyInput.scrollHeight * (line - 2)) / body().split("\n").length;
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
      <div class="confirm-layer" ref={exitDialog} onKeyDown={onKeyDown}>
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
            <Show when={templates().length}>
              <div class="pull-template">
                <span class="task-label">Template</span>
                <SelectMenu
                  below
                  label="Template"
                  value={chosen()}
                  text={chosen() || "None"}
                  options={[
                    ...templates().map((one) => ({ value: one.name, label: one.name })),
                    { value: NO_TEMPLATE, label: "None" },
                  ]}
                  onSelect={(name) => {
                    setChosen(name);
                    void writeDraft();
                  }}
                />
              </div>
            </Show>
            <label class="task-field">
              <span class="task-label pull-label">
                Description<span class="muted">{drafting() ? "Claude is drafting it…" : "Drafted by Claude"}</span>
              </span>
              <textarea
                ref={bodyInput}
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
            <Show when={offer()}>
              {(text) => (
                <DraftOffer
                  text={text()}
                  onUse={() => {
                    setBody(text());
                    setTyped(false);
                    setOffer(undefined);
                  }}
                  onKeep={() => setOffer(undefined)}
                />
              )}
            </Show>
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
            <span class="pull-hint muted">
              <Show when={partsToFill(body())}>
                <button type="button" class="pull-fill" data-tip="Show the next one" onClick={showNextToFill}>
                  {fillHint(body())}
                </button>
              </Show>
              {plan() ? pushHint(plan()!) : ""}
              <PostsAs repo={repo()} before=" " after="." />
            </span>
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
