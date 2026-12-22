import { createEffect, createSignal, For, onCleanup, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { executeCommand } from "../../core";
import { current } from "./current";
import { sessionTitle } from "./history";
import { iconSvg } from "./linkChips";
import {
  fixChecksPrompt,
  markDetail,
  pullsIn,
  pullTitle,
  spokenMark,
  staleNote,
  type KnownPull,
  type MarkState,
  type PullGroup,
} from "./pullMarks";
import { sessionPulls } from "./sessionPulls";
import "./LinkChips.css";
import "./PullMark.css";

const HOVER_DELAY = 400;
const LEAVE_DELAY = 150;
const GAP = 6;
const EDGE = 8;

export const MarkIcon = (props: { state: MarkState }) => (
  <span class="pull-mark-icon" data-state={props.state} innerHTML={iconSvg("pull", props.state)} />
);

export const openPull = (pull: KnownPull, tab: "conversation" | "checks" = "conversation") =>
  void executeCommand("github.openPull", { repo: pull.repo, number: pull.number, tab }).catch((error) =>
    console.error("[pulls] could not open the pull request", error),
  );

export const askToFix = (pull: KnownPull) => {
  current.open(pull.sessionId);
  void executeCommand("session.draft", { text: fixChecksPrompt(pull) }).catch((error) =>
    console.error("[pulls] could not draft the request", error),
  );
};

export function PullMark(props: { groups: PullGroup[]; now: number }) {
  const [open, setOpen] = createSignal(false);
  let mark!: HTMLButtonElement;
  let card: HTMLDivElement | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const pulls = () => pullsIn(props.groups);
  const top = () => pulls()[0];
  const stale = () => {
    const why = sessionPulls.unreachable();
    return why && why !== "signedOut" ? staleNote(top(), why, props.now) : null;
  };

  const later = (show: boolean, delay: number) => {
    clearTimeout(timer);
    timer = setTimeout(() => setOpen(show), delay);
  };
  const close = () => {
    clearTimeout(timer);
    setOpen(false);
  };
  onCleanup(() => clearTimeout(timer));

  const within = (node: EventTarget | null) => node instanceof Node && (mark.contains(node) || !!card?.contains(node));
  const onFocusOut = (e: FocusEvent) => {
    if (!within(e.relatedTarget)) close();
  };

  const buttons = () => [...(card?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape" && open()) {
      close();
      mark.focus();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const all = [mark, ...buttons()];
      if (all.length < 2) return;
      const step = e.key === "ArrowDown" ? 1 : -1;
      all[(all.indexOf(document.activeElement as HTMLButtonElement) + step + all.length) % all.length].focus();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  createEffect(() => {
    if (!open() || !card) return;
    pulls();
    const box = mark.getBoundingClientRect();
    const size = card.getBoundingClientRect();
    const above = box.bottom + GAP + size.height > innerHeight - EDGE && box.top - GAP - size.height > EDGE;
    card.style.left = `${Math.min(Math.max(box.left, EDGE), innerWidth - size.width - EDGE)}px`;
    card.style.top = `${above ? box.top - GAP - size.height : box.bottom + GAP}px`;
  });
  createEffect(() => {
    if (!open()) return;
    const onScroll = (e: Event) => {
      if (!card?.contains(e.target as Node)) close();
    };
    document.addEventListener("scroll", onScroll, true);
    onCleanup(() => document.removeEventListener("scroll", onScroll, true));
  });

  const act = (run: () => void) => {
    close();
    run();
  };

  return (
    <>
      <button
        type="button"
        class="pull-mark"
        classList={{ stale: !!stale() }}
        ref={mark}
        aria-label={`${spokenMark(pulls())}${pulls().length === 1 ? `: ${pullTitle(top())}` : ""}`}
        aria-expanded={open()}
        onPointerEnter={() => later(true, HOVER_DELAY)}
        onPointerLeave={() => later(false, LEAVE_DELAY)}
        onFocus={() => mark.matches(":focus-visible") && setOpen(true)}
        onFocusOut={onFocusOut}
        onKeyDown={onKeyDown}
        onClick={() => (pulls().length > 1 ? setOpen(true) : act(() => openPull(top())))}
      >
        <MarkIcon state={top().mark.state} />
        <Show when={pulls().length > 1}>{pulls().length}</Show>
      </button>
      <Show when={open()}>
        <Portal>
          <div
            class="pull-card"
            ref={card}
            role="dialog"
            aria-label="Pull requests"
            onPointerEnter={() => clearTimeout(timer)}
            onPointerLeave={() => later(false, LEAVE_DELAY)}
            onFocusOut={onFocusOut}
            onKeyDown={onKeyDown}
          >
            <For each={props.groups}>
              {(group) => (
                <>
                  <div class="pull-card-session">{sessionTitle(group.session)}</div>
                  <For each={group.pulls}>
                    {(pull) => (
                      <>
                        <button type="button" class="pull-card-row" onClick={() => act(() => openPull(pull))}>
                          <MarkIcon state={pull.mark.state} />
                          <span class="pull-card-title">
                            {pullTitle(pull)} <span class="muted">#{pull.number}</span>
                          </span>
                          <span class="pull-card-state" classList={{ bad: pull.mark.state === "failed" }}>
                            {markDetail(pull.mark, props.now)}
                          </span>
                        </button>
                        <Show when={pull.mark.state === "failed"}>
                          <div class="pull-card-actions">
                            <button type="button" onClick={() => act(() => openPull(pull, "checks"))}>
                              See the checks
                            </button>
                            <button type="button" class="quiet" onClick={() => act(() => askToFix(pull))}>
                              Ask Claude to fix
                            </button>
                          </div>
                        </Show>
                      </>
                    )}
                  </For>
                </>
              )}
            </For>
            <Show when={stale()}>{(note) => <p class="pull-card-note">{note()}</p>}</Show>
          </div>
        </Portal>
      </Show>
    </>
  );
}
