import { getCurrentWindow } from "@tauri-apps/api/window";
import { createResource, createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { Dynamic } from "solid-js/web";
import {
  activateFeature,
  allTold,
  commands,
  events,
  executeCommand,
  forgetLayout,
  onTop,
  overlays,
  panes,
  tellWindow,
  workspace,
  type OwnWindow as Shown,
} from "./core";
import {
  drafts,
  joined,
  keptInOwnWindow,
  sessionFeature,
  sessionStatus,
  sessionTitle,
  type SessionSummary,
} from "./features/session";
import { applyAppearance, zoomShortcuts } from "./features/settings";
import { terminalFeature } from "./features/terminal";
import { Spinner } from "./ui/Spinner";
import { PageMenu } from "./PageMenu";
import { Workspace } from "./Workspace";
import "./App.css";
import "./TitleBar.css";
import "./OwnWindow.css";

const LAYOUT = "own window";
const report = (error: unknown) => console.error("[window]", error);

export function startOwnWindow() {
  applyAppearance();
  zoomShortcuts();
  forgetLayout(LAYOUT);
  workspace.setScope(LAYOUT);
  for (const feature of [sessionFeature, terminalFeature]) activateFeature(feature, keptInOwnWindow);
}

/** A window with one session in it, or one pane of a session. */
export function OwnWindow(props: Shown) {
  const window = getCurrentWindow();
  const [kept, setKept] = createSignal(false);
  const keepOnTop = (on: boolean) =>
    window.setAlwaysOnTop(on).then(() => {
      setKept(on);
      onTop.set(props.label, on);
    }, report);
  if (onTop.get(props.label)) void keepOnTop(true);

  const [session, { refetch }] = createResource(() =>
    executeCommand<SessionSummary[]>("session.list").then(
      (sessions) => sessions.find(({ id }) => id === props.sessionId) ?? null,
      () => null,
    ),
  );
  const title = () => (session.latest ? sessionTitle(session.latest) : "");
  const pane = () => (props.pane ? panes.get(props.pane) : undefined);
  const status = () => sessionStatus(props.sessionId);

  const settle = async () => {
    drafts.saveAll();
    await allTold();
  };
  const moveBack = async () => {
    drafts.saveAll();
    tellWindow("main", "back", { sessionId: props.sessionId, pane: props.pane });
    await allTold();
    await window.destroy();
  };

  onMount(() => {
    const changed = events.on("sidecar.event", ({ payload }) => {
      if (payload.type === "sessions.changed") void refetch();
    });
    const closing = window.onCloseRequested(settle);
    const shortcut = commands.register({
      id: "window.close",
      title: "Close this window",
      keybinding: "Ctrl+W",
      run: () => window.close(),
    });
    onCleanup(() => {
      changed.dispose();
      shortcut.dispose();
      void closing.then((stop) => stop());
    });
  });

  return (
    <div class="frame own-window" classList={{ alone: !props.pane && workspace.openCount() < 2 }}>
      <header class="titlebar">
        <span class="own-mark">
          <Show when={status() === "running"}>
            <Spinner />
          </Show>
          <Show when={status() === "waiting"}>
            <span class="own-needs" role="img" aria-label="Needs you" />
          </Show>
        </span>
        <h1 class="own-title" data-tauri-drag-region>
          <Show when={pane()}>{(shown) => <span class="own-pane">{shown().title}</span>}</Show>
          {title()}
        </h1>
        <div class="titlebar-items">
          <button
            type="button"
            class="own-button"
            aria-pressed={kept()}
            aria-label="Keep on top"
            data-tip={kept() ? "Stays on top of other windows" : "Keep on top"}
            onClick={() => void keepOnTop(!kept())}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M6 2.5h4M6.5 2.5v4L4.5 9h7l-2-2.5v-4M8 9v4.5" />
            </svg>
          </button>
          <button
            type="button"
            class="own-button"
            aria-label="Move back to the main window"
            data-tip="Move back to the main window"
            onClick={() => void moveBack().catch(report)}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M6.5 4H3v9h9V9.5M13 3 8 8M8 4.5V8h3.5" />
            </svg>
          </button>
        </div>
        <div class="titlebar-window">
          <button type="button" aria-label="Minimize" onClick={() => void window.minimize()}>
            <svg viewBox="0 0 10 10" aria-hidden="true">
              <path d="M0 5h10" />
            </svg>
          </button>
          <button type="button" class="titlebar-close" aria-label="Close" onClick={() => void window.close()}>
            <svg viewBox="0 0 10 10" aria-hidden="true">
              <path d="M0 0l10 10M10 0 0 10" />
            </svg>
          </button>
        </div>
      </header>
      <main class="own-body">
        <Show when={joined()}>
          <Show when={props.pane} fallback={<Workspace />}>
            <Show when={pane()}>
              {(shown) => (
                <div class="pane-body">
                  <Dynamic component={shown().component} setTitle={() => {}} />
                </div>
              )}
            </Show>
          </Show>
        </Show>
      </main>
      <For each={overlays.all()}>{(overlay) => <Dynamic component={overlay.component} />}</For>
      <PageMenu />
    </div>
  );
}
