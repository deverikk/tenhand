import { createEffect, createSignal, For, on, onMount, Show } from "solid-js";
import { createTicking } from "../../ui/ticking";
import { createPopover } from "./SessionOptions";
import {
  agoText,
  contextGroups,
  roomText,
  SHOW_NUMBER_AT,
  shortenedText,
  tokensText,
  type ContextGroup,
  type Shortened,
} from "./context";
import type { SessionContext } from "./sessionContext";
import "./ContextMeter.css";

export type ContextView = "card" | "shorten";

const CIRCUMFERENCE = 37.7;
const RECENT_MS = 5 * 60_000;

function Ring(props: { percent: number }) {
  return (
    <svg class="context-ring" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <circle cx="8" cy="8" r="6" />
      <circle
        class="context-arc"
        cx="8"
        cy="8"
        r="6"
        stroke-dasharray={`${(props.percent / 100) * CIRCUMFERENCE} ${CIRCUMFERENCE}`}
        transform="rotate(-90 8 8)"
      />
    </svg>
  );
}

const Chevron = () => (
  <svg class="context-chevron" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
    <path d="m6 3.5 4.5 4.5L6 12.5" />
  </svg>
);

function Group(props: {
  group: ContextGroup;
  tone: number;
  open: boolean;
  onToggle(open: boolean): void;
  onTurnOff(connector: string, tokens: number): void;
}) {
  const row = () => (
    <>
      <span class={`context-square tone-${props.tone}`} aria-hidden="true" />
      <span class="context-name">{props.group.name}</span>
      <span class="context-value">{tokensText(props.group.tokens)}</span>
    </>
  );
  return (
    <Show
      when={props.group.parts.length}
      fallback={
        <div class="context-row plain">
          {row()}
          <span class="context-chevron" />
        </div>
      }
    >
      <button
        type="button"
        class="context-row"
        aria-expanded={props.open}
        onClick={() => props.onToggle(!props.open)}
        onKeyDown={(e) => {
          if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
          e.preventDefault();
          e.stopPropagation();
          props.onToggle(e.key === "ArrowRight");
        }}
      >
        {row()}
        <Chevron />
      </button>
      <Show when={props.open}>
        <For each={props.group.parts}>
          {(part) => (
            <div class="context-row sub" classList={{ unused: part.unused }}>
              <span class="context-name">
                {part.name}
                <Show when={part.unused}>
                  <small>Not used in this session</small>
                </Show>
              </span>
              <span class="context-value">{tokensText(part.tokens)}</span>
              <Show when={part.unused} fallback={<span class="context-chevron" />}>
                <button
                  type="button"
                  class="context-button outlined"
                  onClick={() => props.onTurnOff(part.connector!, part.tokens)}
                >
                  Turn off here
                </button>
              </Show>
            </div>
          )}
        </For>
      </Show>
    </Show>
  );
}

function ShortenForm(props: { onCancel(): void; onShorten(keep: string): void }) {
  let field!: HTMLTextAreaElement;
  const [keep, setKeep] = createSignal("");
  onMount(() => queueMicrotask(() => field.focus()));
  return (
    <form
      class="context-shorten"
      onSubmit={(e) => {
        e.preventDefault();
        props.onShorten(keep().trim());
      }}
    >
      <b class="context-title">Shorten the conversation</b>
      <p class="context-note">Claude goes on from a summary. You can still read everything above it.</p>
      <label>
        <span>
          What to keep <small>(optional)</small>
        </span>
        <textarea
          ref={field}
          rows="3"
          value={keep()}
          onInput={(e) => setKeep(e.currentTarget.value)}
          onKeyDown={(e) => e.key !== "Escape" && e.stopPropagation()}
        />
      </label>
      <div class="context-actions">
        <span class="context-caption">Uses your plan like a message</span>
        <button type="button" class="context-button quiet" onClick={() => props.onCancel()}>
          Cancel
        </button>
        <button type="submit" class="context-button primary">
          Shorten
        </button>
      </div>
    </form>
  );
}

export function ContextMeter(props: {
  context: SessionContext;
  /** Which part is open, if any; held outside so commands can open it. */
  view: ContextView | null;
  onView(view: ContextView | null): void;
  tools: ReadonlySet<string>;
  shortened: Shortened | null;
  /** Why the conversation can't be shortened now. */
  blocked: string | null;
  onShorten(keep: string): void;
  onContinue(): void;
  onShowShortened(): void;
  onTurnOff(connector: string, tokens: number): void;
  onLeave(): void;
}) {
  const popover = createPopover();
  const now = createTicking(30_000);
  const reading = () => props.context.reading();
  const percent = () => props.context.percent() ?? 0;
  const [open, setOpen] = createSignal<ReadonlyMap<string, boolean>>(new Map());

  createEffect(
    on(
      () => props.view,
      (view) => {
        if (view && !popover.open()) {
          if (!reading() || props.context.following()) void props.context.read();
          popover.show();
        } else if (!view && popover.open()) popover.close();
      },
    ),
  );
  createEffect(on(popover.open, (shown) => !shown && props.view && props.onView(null), { defer: true }));

  const close = () => {
    popover.close();
    props.onLeave();
  };

  const groups = () => {
    const last = reading();
    return last && !props.context.following() ? contextGroups(last, props.tools) : [];
  };
  const isOpen = (group: ContextGroup) => open().get(group.name) ?? group.parts.some(({ unused }) => unused);

  const caption = () => {
    const last = reading()!;
    if (!props.context.started()) return "Before your first message";
    const readAt = props.context.readAt();
    if (!props.context.running() && readAt !== null && now() - readAt > RECENT_MS)
      return `As of ${agoText(readAt, now())}`;
    return `${tokensText(last.used)} of ${tokensText(last.max)} tokens`;
  };

  return (
    <div
      class="session-options context-meter"
      ref={popover.root}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !popover.open()) return;
        e.preventDefault();
        e.stopPropagation();
        close();
      }}
    >
      <button
        type="button"
        class="context-trigger"
        classList={{ numbered: percent() >= SHOW_NUMBER_AT }}
        ref={popover.trigger}
        aria-haspopup="dialog"
        aria-expanded={popover.open()}
        aria-label={reading() ? `Conversation ${percent()}% full` : "How full the conversation is"}
        data-tip={reading() ? `${percent()}% full` : "How full the conversation is"}
        onClick={() => props.onView(popover.open() ? null : "card")}
      >
        <Ring percent={percent()} />
        <Show when={percent() >= SHOW_NUMBER_AT}>
          <span class="context-number">{percent()}%</span>
        </Show>
      </button>
      <popover.Panel class="context-card" label="How full the conversation is">
        <Show
          when={props.view !== "shorten"}
          fallback={<ShortenForm onCancel={() => props.onView("card")} onShorten={props.onShorten} />}
        >
          <Show
            when={reading()}
            fallback={
              <p class="context-note" role="status">
                {props.context.error() && !props.context.busy()
                  ? `Couldn't read how full it is: ${props.context.error()}`
                  : "Reading what fills this conversation…"}
              </p>
            }
          >
            {(last) => (
              <>
                <div class="context-head">
                  <b class="context-title">{percent()}% full</b>
                  <span class="context-caption">{caption()}</span>
                </div>
                <div class="context-bar" aria-hidden="true">
                  <Show
                    when={groups().length}
                    fallback={<i class="tone-1" style={{ width: `${(last().used / last().max) * 100}%` }} />}
                  >
                    <For each={groups()}>
                      {(group, index) => (
                        <Show when={group.tokens}>
                          <i class={`tone-${index() + 1}`} style={{ width: `${(group.tokens / last().max) * 100}%` }} />
                        </Show>
                      )}
                    </For>
                  </Show>
                  <Show when={last().shortensAt}>
                    {(at) => <span class="context-mark" style={{ left: `${(at() / last().max) * 100}%` }} />}
                  </Show>
                </div>
                <p class="context-note">{roomText(last())}</p>
                <Show when={groups().length}>
                  <div class="context-rows">
                    <For each={groups()}>
                      {(group, index) => (
                        <Show when={group.tokens}>
                          <Group
                            group={group}
                            tone={index() + 1}
                            open={isOpen(group)}
                            onToggle={(next) => setOpen((all) => new Map(all).set(group.name, next))}
                            onTurnOff={props.onTurnOff}
                          />
                        </Show>
                      )}
                    </For>
                  </div>
                </Show>
              </>
            )}
          </Show>
          <Show when={props.shortened}>
            {(shortened) => (
              <div class="context-foot">
                <span class="context-note">{shortenedText(shortened(), now())}</span>
                <button
                  type="button"
                  class="context-button quiet"
                  onClick={() => {
                    popover.close();
                    props.onShowShortened();
                  }}
                >
                  Show
                </button>
              </div>
            )}
          </Show>
          <Show when={props.context.started()}>
            <div class="context-foot">
              <button
                type="button"
                class="context-button"
                aria-disabled={props.blocked ? "true" : undefined}
                data-tip={props.blocked ?? undefined}
                onClick={() => !props.blocked && props.onView("shorten")}
              >
                Shorten now…
              </button>
              <button type="button" class="context-button quiet" onClick={() => props.onContinue()}>
                Continue in a new session
              </button>
            </div>
          </Show>
        </Show>
      </popover.Panel>
    </div>
  );
}
