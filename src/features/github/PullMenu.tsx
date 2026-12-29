import { invoke } from "@tauri-apps/api/core";
import { createEffect, createResource, createSignal, on, onCleanup, Show } from "solid-js";
import { askConfirm } from "../../ui/confirm";
import { dismissOnOutside } from "./MergeBox";
import { PickMenu } from "./PickMenu";
import { whyNot } from "./pullEdit";
import type { PullDetail } from "./pulls";
import "./PullEdit.css";

const TYPING = 250;

export interface PullWork {
  /** Said when it fails, such as "Couldn't close it". */
  failed: string;
  run(): Promise<unknown>;
}

/** What you rarely do to a pull request: close it, make it a draft again, or change its base. */
export function PullMenu(props: { repo: string; pull: PullDetail; id: string; onWork(work: PullWork): void }) {
  let trigger!: HTMLButtonElement;
  const [open, setOpen] = createSignal(false);
  const [picking, setPicking] = createSignal(false);
  createEffect(
    on(
      () => props.pull.number,
      () => {
        setOpen(false);
        setPicking(false);
      },
    ),
  );

  const close = async () => {
    setOpen(false);
    const { repo, pull } = props;
    const sure = await askConfirm({
      title: `Close #${pull.number} without merging?`,
      body: `${pull.head} stays as it is, and the pull request can be opened again on GitHub.`,
      action: "Close it",
      danger: true,
    });
    if (sure)
      props.onWork({
        failed: "Couldn't close it",
        run: () => invoke("github_close_pull", { repo, number: pull.number }),
      });
  };
  const toDraft = () => {
    setOpen(false);
    const { repo, id } = props;
    props.onWork({
      failed: "Couldn't make it a draft",
      run: () => invoke("github_set_draft", { repo, id, draft: true }),
    });
  };
  const changeBase = async (base: string) => {
    setPicking(false);
    const { repo, pull } = props;
    if (base === pull.base) return;
    const sure = await askConfirm({
      title: `Merge into ${base} instead of ${pull.base}?`,
      body: `The changes and checks are compared with ${base} from then on. Comments on lines that aren't part of it any more become outdated.`,
      action: "Change the base",
    });
    if (sure)
      props.onWork({
        failed: "Couldn't change the base",
        run: () => invoke("github_change_base", { repo, number: pull.number, base }),
      });
  };

  return (
    <span class="pe-more">
      <button
        type="button"
        class="pr-button icon quiet"
        aria-label="More"
        data-tip="More"
        aria-haspopup="menu"
        aria-expanded={open()}
        ref={trigger}
        onClick={() => setOpen(!open())}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M3.5 8h.01M8 8h.01M12.5 8h.01" stroke-width="2" />
        </svg>
      </button>
      <Show when={open()}>
        <Items
          pull={props.pull}
          onClosePull={() => void close()}
          onDraft={toDraft}
          onBase={() => {
            setOpen(false);
            setPicking(true);
          }}
          onClose={() => setOpen(false)}
        />
      </Show>
      <Show when={picking()}>
        <BasePicker
          repo={props.repo}
          anchor={trigger}
          base={props.pull.base}
          head={props.pull.sameRepo ? props.pull.head : null}
          onPick={(base) => void changeBase(base)}
          onClose={() => setPicking(false)}
        />
      </Show>
    </span>
  );
}

function Items(props: { pull: PullDetail; onClosePull(): void; onDraft(): void; onBase(): void; onClose(): void }) {
  let menu!: HTMLDivElement;
  dismissOnOutside(
    () => menu,
    () => props.onClose(),
  );
  queueMicrotask(() => menu.querySelector<HTMLElement>("[role=menuitem]")?.focus());
  const onKeyDown = (event: KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const items = [...menu.querySelectorAll<HTMLElement>("[role=menuitem]")];
    const index = items.indexOf(document.activeElement as HTMLElement);
    items[(index + step + items.length) % items.length]?.focus();
  };
  return (
    <div class="menu pe-menu" role="menu" aria-label="More" ref={menu} onKeyDown={onKeyDown}>
      <button type="button" class="menu-item" role="menuitem" onClick={() => props.onClosePull()}>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M4.5 4.5l7 7m0-7l-7 7" />
        </svg>
        <span>Close</span>
      </button>
      <Show when={!props.pull.draft}>
        <button type="button" class="menu-item" role="menuitem" onClick={() => props.onDraft()}>
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M3 13l.6-2.6L10.8 3.2a1.2 1.2 0 0 1 1.7 0l.3.3a1.2 1.2 0 0 1 0 1.7L5.6 12.4z" />
          </svg>
          <span>Back to draft</span>
          <span class="pe-menu-note">Reviewers are told</span>
        </button>
      </Show>
      <button type="button" class="menu-item" role="menuitem" onClick={() => props.onBase()}>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M5 3v10M11 3.5v2a2.5 2.5 0 0 1-2.5 2.5H5M11 3.5h.01M5 13h.01" />
        </svg>
        <span>Change the base branch…</span>
        <span class="pe-menu-note">{props.pull.base}</span>
      </button>
    </div>
  );
}

function BasePicker(props: {
  repo: string;
  anchor: HTMLElement;
  base: string;
  head: string | null;
  onPick(base: string): void;
  onClose(): void;
}) {
  const [typed, setTyped] = createSignal("");
  let timer: number | undefined;
  onCleanup(() => clearTimeout(timer));
  const [branches] = createResource(
    () => ({ repo: props.repo, typed: typed() }),
    (key) => invoke<string[]>("github_branch_names", key),
  );
  const names = () => (branches.error ? [] : (branches.latest ?? [])).filter((name) => name !== props.head);
  return (
    <PickMenu
      anchor={props.anchor}
      label="Base branch"
      placeholder="Find a branch"
      groups={[{ picks: names().map((name) => ({ key: name, name })) }]}
      chosen={props.base}
      loading={branches.loading}
      error={branches.error ? whyNot(branches.error) : undefined}
      empty="No branch matches."
      onTyped={(text) => {
        clearTimeout(timer);
        timer = window.setTimeout(() => setTyped(text.trim()), TYPING);
      }}
      onPick={(pick) => props.onPick(pick.key)}
      onClose={props.onClose}
    />
  );
}
