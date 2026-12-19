import { openUrl } from "@tauri-apps/plugin-opener";
import { createEffect, createSignal, Match, onCleanup, onMount, Show, Switch } from "solid-js";
import { executeCommand } from "../../core";
import { Spinner } from "../../ui/Spinner";
import { checksFailed, fixPrompt, STATE_WORD, type GithubRef, type LinkState } from "./githubLinks";
import { chipRef, copyLink, linkStates, refreshChip } from "./linkChips";
import "./LinkCard.css";

const HOVER_DELAY = 400;
const LEAVE_DELAY = 150;
const GAP = 6;
const EDGE = 8;

const chipAt = (node: EventTarget | null) =>
  node instanceof Element ? node.closest<HTMLElement>(".message .gh-chip") : null;

function Cross() {
  return (
    <svg class="link-card-mark" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M4 4l8 8M12 4l-8 8" />
    </svg>
  );
}

function Check() {
  return (
    <svg class="link-card-mark" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3.5 8.5l3 3 6-7" />
    </svg>
  );
}

function Pill(props: { state: LinkState }) {
  return (
    <Show
      when={checksFailed(props.state)}
      fallback={
        <span class="link-pill" data-state={props.state.state}>
          {STATE_WORD[props.state.state]}
        </span>
      }
    >
      <span class="link-pill" data-state="closed">
        <Cross />
        Checks failed
      </span>
    </Show>
  );
}

function Details(props: { gh: GithubRef; state: LinkState; onDone(): void }) {
  const open = () => {
    props.onDone();
    void openUrl(props.gh.url).catch((error) => console.error("[links] could not open the link", error));
  };
  const askFix = () => {
    props.onDone();
    void executeCommand("session.draft", { text: fixPrompt(props.gh, props.state) }).catch((error) =>
      console.error("[links] could not draft the request", error),
    );
  };
  const checks = () => props.state.checks;
  return (
    <>
      <Show when={props.state.title}>
        <div class="link-card-title">{props.state.title}</div>
      </Show>
      <Show when={props.state.head && props.state.base}>
        <div class="link-card-branch">
          <span>{props.state.head}</span>
          <svg viewBox="0 0 18 12" aria-hidden="true">
            <path d="M1 6h15M12 2l4 4-4 4" />
          </svg>
          <span>{props.state.base}</span>
        </div>
      </Show>
      <div class="link-card-stats">
        <Show when={checks()?.failed}>
          <span class="link-card-failed">
            <Cross />
            {checks()!.failed} failed
          </span>
        </Show>
        <Show when={checks()?.passed}>
          <span>
            <span class="link-card-passed">
              <Check />
            </span>
            {checks()!.passed} passed
          </span>
        </Show>
        <Show when={checks()?.running}>
          <span>
            <Spinner />
            {checks()!.running} running
          </span>
        </Show>
        <Show when={props.state.files !== null}>
          <span>
            {props.state.files} {props.state.files === 1 ? "file" : "files"}
          </span>
        </Show>
      </div>
      <div class="link-card-actions">
        <Show
          when={checksFailed(props.state)}
          fallback={
            <button type="button" class="link-card-button" onClick={open}>
              Open on GitHub
            </button>
          }
        >
          <button type="button" class="link-card-button" onClick={askFix}>
            Ask Claude to fix
          </button>
          <button type="button" class="link-card-button quiet" onClick={open}>
            Open on GitHub
          </button>
        </Show>
      </div>
    </>
  );
}

/** Full detail for a pull request, issue or commit chip, on hover or keyboard focus. */
export function LinkCard() {
  const [chip, setChip] = createSignal<HTMLElement | null>(null);
  const [state, setState] = createSignal<LinkState | null>(null);
  let card: HTMLDivElement | undefined;
  let openTimer: number | undefined;
  let closeTimer: number | undefined;

  const show = (target: HTMLElement) => {
    clearTimeout(closeTimer);
    if (chip() === target) return;
    const ref = chipRef(target);
    if (!ref) return;
    setChip(target);
    setState(null);
    void linkStates.get(ref).then((found) => chip() === target && setState(found));
    void refreshChip(target);
  };
  const hide = () => {
    clearTimeout(openTimer);
    setChip(null);
  };
  const hideSoon = () => {
    clearTimeout(closeTimer);
    closeTimer = window.setTimeout(hide, LEAVE_DELAY);
  };
  const within = (node: EventTarget | null) => node instanceof Node && (card?.contains(node) || chip()?.contains(node));

  onMount(() => {
    const over = (e: PointerEvent) => {
      if (within(e.target)) return void clearTimeout(closeTimer);
      const target = chipAt(e.target);
      if (!target) return;
      clearTimeout(openTimer);
      openTimer = window.setTimeout(() => show(target), HOVER_DELAY);
    };
    const out = (e: PointerEvent) => {
      if (chipAt(e.target) && !chip()) clearTimeout(openTimer);
      if (chip() && !within(e.relatedTarget)) hideSoon();
    };
    const focusIn = (e: FocusEvent) => {
      const target = chipAt(e.target);
      if (target?.matches(":focus-visible")) show(target);
      else if (!within(e.target)) hide();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !chip()) return;
      const was = chip();
      hide();
      if (card?.contains(document.activeElement)) was?.focus();
    };
    const scroll = (e: Event) => {
      if (!card?.contains(e.target as Node)) hide();
    };
    document.addEventListener("pointerover", over);
    document.addEventListener("pointerout", out);
    document.addEventListener("focusin", focusIn);
    document.addEventListener("keydown", key);
    document.addEventListener("scroll", scroll, true);
    onCleanup(() => {
      document.removeEventListener("pointerover", over);
      document.removeEventListener("pointerout", out);
      document.removeEventListener("focusin", focusIn);
      document.removeEventListener("keydown", key);
      document.removeEventListener("scroll", scroll, true);
      clearTimeout(openTimer);
      clearTimeout(closeTimer);
    });
  });

  createEffect(() => {
    const target = chip();
    state();
    if (!target || !card) return;
    const box = target.getBoundingClientRect();
    const size = card.getBoundingClientRect();
    const above = box.bottom + GAP + size.height > innerHeight - EDGE && box.top - GAP - size.height > EDGE;
    card.style.left = `${Math.min(Math.max(box.left, EDGE), innerWidth - size.width - EDGE)}px`;
    card.style.top = `${above ? box.top - GAP - size.height : box.bottom + GAP}px`;
  });

  return (
    <Show when={chip()}>
      {(target) => {
        const ref = () => chipRef(target())!;
        return (
          <div
            class="link-card"
            ref={card}
            role="group"
            aria-label={target().getAttribute("aria-label") ?? ""}
            onContextMenu={(e) => {
              e.preventDefault();
              void copyLink(target());
            }}
          >
            <div class="link-card-top">
              <span class="link-card-repo">
                {ref().owner}/{ref().repo}
              </span>
              <span class="link-card-gap" />
              <Show when={state()}>{(found) => <Pill state={found()} />}</Show>
            </div>
            <Switch>
              <Match when={!state()}>
                <div class="link-card-note">
                  <Spinner />
                  Reading from GitHub…
                </div>
              </Match>
              <Match when={state()!.state === "unknown"}>
                <div class="link-card-note">{state()!.reason ?? "Couldn't read this from GitHub."}</div>
              </Match>
              <Match when={state()}>{(found) => <Details gh={ref()} state={found()} onDone={hide} />}</Match>
            </Switch>
          </div>
        );
      }}
    </Show>
  );
}
