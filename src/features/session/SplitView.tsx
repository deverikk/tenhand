import { createEffect, createResource, createSignal, For, onCleanup, onMount, Show, type JSX } from "solid-js";
import { Portal } from "solid-js/web";
import { events, executeCommand, workspace } from "../../core";
import { Spinner } from "../../ui/Spinner";
import { composerFocus } from "./composerDraft";
import { current, type CurrentSession } from "./current";
import { sessionTitle, type SessionSummary } from "./history";
import { projectKey } from "./projects";
import { runs } from "./runs";
import { sessionDrag, setDropArea } from "./sessionDrag";
import { isTooNarrow, shareAt } from "./savedSplit";
import "./SplitView.css";

const STEP = 0.02;

/** The chat: one session, or two next to each other. */
export function SplitView(props: {
  children(session: CurrentSession, active: () => boolean, mixed: () => boolean): JSX.Element;
}) {
  let host!: HTMLDivElement;
  const [share, setShare] = createSignal(0.5);
  const [held, setHeld] = createSignal(false);
  const tabbed = () => current.split() && current.narrow();

  const [sessions, { refetch }] = createResource(
    () => current.split() || undefined,
    () => executeCommand<SessionSummary[]>("session.list").catch(() => []),
  );
  const sub = events.on("sidecar.event", ({ payload }) => {
    if (payload.type === "sessions.changed" && current.split()) void refetch();
  });
  onCleanup(() => sub.dispose());
  const summary = (id: string) => sessions.latest?.find((session) => session.id === id);
  const titleOf = (id: string) => {
    const found = summary(id);
    return found ? sessionTitle(found) : "New session";
  };

  const mixed = () => {
    const found = current.sides().flatMap(({ id }) => summary(id) ?? []);
    return new Set(found.map(({ folder }) => projectKey(folder))).size > 1;
  };

  onMount(() => {
    const observer = new ResizeObserver(([entry]) => {
      const { width } = entry.contentRect;
      if (width) current.setNarrow(isTooNarrow(width));
    });
    observer.observe(host);
    setDropArea(() => host);
    onCleanup(() => {
      observer.disconnect();
      setDropArea(undefined);
    });
  });
  createEffect(() => {
    if (!current.split()) setShare(0.5);
  });

  const drag = (e: PointerEvent) => {
    if (e.button !== 0) return;
    const line = e.currentTarget as HTMLElement;
    line.setPointerCapture(e.pointerId);
    setHeld(true);
  };
  const move = (e: PointerEvent) => {
    if (!held()) return;
    const { left, width } = host.getBoundingClientRect();
    setShare(shareAt(e.clientX, left, width));
  };
  const nudge = (e: KeyboardEvent) => {
    const by = e.key === "ArrowLeft" ? -STEP : e.key === "ArrowRight" ? STEP : 0;
    if (!by) return;
    e.preventDefault();
    const { left, width } = host.getBoundingClientRect();
    setShare(shareAt(left + (share() + by) * width, left, width));
  };
  createEffect(() => workspace.setShowing(current.split() ? titleOf(current.id()) : null));
  onCleanup(() => workspace.setShowing(null));

  const pickTab = (index: number) => {
    current.activate(index);
    composerFocus.request();
  };

  return (
    <div
      class="split"
      classList={{ two: current.split(), tabbed: tabbed() }}
      style={{ "--share": `${share() * 100}%` }}
      ref={host}
    >
      <Show when={tabbed()}>
        <div class="split-tabs" role="tablist" aria-label="Open sessions">
          <For each={current.sides()}>
            {(side, index) => (
              <button
                type="button"
                role="tab"
                class="split-tab"
                aria-selected={index() === current.active()}
                onClick={() => pickTab(index())}
              >
                <Show
                  when={runs.needsYou(side.id) || (summary(side.id)?.unread && index() !== current.active())}
                  fallback={
                    <Show when={runs.running(side.id)}>
                      <Spinner />
                    </Show>
                  }
                >
                  <span class="split-mark" role="img" aria-label={runs.needsYou(side.id) ? "Needs you" : "Unread"} />
                </Show>
                <span>{titleOf(side.id)}</span>
              </button>
            )}
          </For>
        </div>
      </Show>
      <div class="split-sides">
        <For each={current.sides()}>
          {(side, index) => {
            const active = () => index() === current.active();
            const enter = () => current.activate(index());
            return (
              <div
                class="split-side"
                classList={{ active: active() }}
                style={{ "grid-column": index() && !tabbed() ? 3 : 1 }}
                hidden={tabbed() && !active()}
                role={current.split() ? "group" : undefined}
                aria-label={current.split() ? `${index() ? "Right" : "Left"}, ${titleOf(side.id)}` : undefined}
                data-split-side
                on:pointerdown={{ handleEvent: enter, capture: true }}
                on:focusin={enter}
              >
                {props.children(side, active, mixed)}
              </div>
            );
          }}
        </For>
        <Show when={current.split() && !tabbed()}>
          <div
            class="split-line"
            classList={{ held: held() }}
            role="separator"
            tabindex="0"
            aria-orientation="vertical"
            aria-label="Resize the two sessions"
            aria-valuenow={Math.round(share() * 100)}
            onPointerDown={drag}
            onPointerMove={move}
            onLostPointerCapture={() => setHeld(false)}
            onDblClick={() => setShare(0.5)}
            onKeyDown={nudge}
          />
        </Show>
      </div>
      <Show when={sessionDrag.dragged()}>
        {(dragged) => (
          <>
            <Show when={dragged().side}>
              {(side) => (
                <div class={`split-drop ${side()}`}>
                  <span>Open on the {side()}</span>
                </div>
              )}
            </Show>
            <Portal>
              <div class="session-ghost" style={{ left: `${dragged().x}px`, top: `${dragged().y}px` }}>
                {dragged().title}
              </div>
            </Portal>
          </>
        )}
      </Show>
    </div>
  );
}
