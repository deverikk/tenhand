import { createEffect, createSignal, Match, on, onCleanup, onMount, Show, Switch } from "solid-js";
import { openUrl } from "@tauri-apps/plugin-opener";
import { activePage, events, executeCommand, type PaneProps } from "../../core";
import { EmptyState } from "../../ui/EmptyState";
import type { SessionPlace } from "../session/feature";
import { overlayOpen, previewFor, takeWanted, wantRequests, type Bounds } from "./previews";
import "./PreviewPane.css";

export function PreviewIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="5.75" />
      <path d="M2.5 8h11M8 2.25c1.7 1.7 2.4 3.6 2.4 5.75S9.7 12.05 8 13.75C6.3 12.05 5.6 10.15 5.6 8S6.3 3.95 8 2.25z" />
    </svg>
  );
}

export function PreviewPane(_props: PaneProps) {
  const [place, setPlace] = createSignal<SessionPlace | null | undefined>(undefined);
  const refresh = () =>
    executeCommand<SessionPlace | null>("session.place")
      .then((next) => setPlace((previous) => (previous?.sessionId === next?.sessionId ? previous : next)))
      .catch(() => setPlace(null));
  onMount(() => {
    void refresh();
    const viewed = events.on("session.viewed", () => void refresh());
    onCleanup(() => viewed.dispose());
  });

  return (
    <Switch>
      <Match when={place()} keyed>
        {(current) => <SessionPreviewView place={current} />}
      </Match>
      <Match when={place() === null}>
        <EmptyState
          class="preview-empty"
          icon={<PreviewIcon />}
          title="No session open"
          body="Open a session, and its preview shows the dev server running in its worktree."
        />
      </Match>
    </Switch>
  );
}

const split = (url: string) => {
  if (!URL.canParse(url)) return { origin: url, rest: "" };
  const parsed = new URL(url);
  return {
    origin: parsed.host,
    rest: `${parsed.pathname === "/" ? "" : parsed.pathname}${parsed.search}${parsed.hash}`,
  };
};

function SessionPreviewView(props: { place: SessionPlace }) {
  const preview = previewFor(props.place.sessionId);
  const home = props.place.port ? `http://localhost:${props.place.port}/` : null;
  const asked = takeWanted(props.place.sessionId);
  const [target, setTarget] = createSignal(asked ?? preview.url() ?? home);
  // Set when an address is asked for, so it loads even if the page is already on it.
  let force = asked !== undefined;
  let host!: HTMLDivElement;

  const bounds = (): Bounds | null => {
    // A page such as Settings covers the panes without unmounting them.
    if (!host.isConnected || overlayOpen() || activePage.get() !== null) return null;
    const rect = host.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return null;
    // The native webview is placed in physical pixels, which also covers the app's own zoom.
    const scale = window.devicePixelRatio;
    return {
      x: Math.round(rect.left * scale),
      y: Math.round(rect.top * scale),
      width: Math.round(rect.width * scale),
      height: Math.round(rect.height * scale),
    };
  };

  const sync = () => {
    const url = target();
    if (!url) return;
    const where = bounds();
    if (force || preview.requested() === null) {
      if (!where) return;
      force = false;
      preview.open(url, where);
    } else preview.place(preview.blocked() ? null : where);
  };

  createEffect(
    on(wantRequests, () => {
      const url = takeWanted(props.place.sessionId);
      if (!url) return;
      force = true;
      setTarget(url);
      sync();
    }),
  );
  createEffect(on([overlayOpen, preview.blocked, activePage.get], () => sync()));

  onMount(() => {
    const observer = new ResizeObserver(() => sync());
    observer.observe(host);
    window.addEventListener("resize", sync);
    onCleanup(() => {
      observer.disconnect();
      window.removeEventListener("resize", sync);
      preview.place(null);
    });
  });

  const shown = () => preview.url() ?? target();

  return (
    <div class="preview-pane">
      <div class="preview-bar" role="toolbar" aria-label="Preview">
        <Show when={shown()}>
          {(url) => (
            <div class="preview-address" title={url()} classList={{ loading: preview.loading() }}>
              <PreviewIcon />
              <span class="preview-url">
                <span class="preview-origin">{split(url()).origin}</span>
                {split(url()).rest}
              </span>
            </div>
          )}
        </Show>
        <Show when={shown()}>
          {(url) => (
            <button
              type="button"
              class="preview-tool"
              aria-label="Open in your browser"
              data-tip="Open in your browser"
              onClick={() => void openUrl(url()).catch((error) => console.error("[preview] could not open", error))}
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M9 3h4v4M13 3 7.5 8.5M11.5 9.5v3a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3" />
              </svg>
            </button>
          )}
        </Show>
      </div>
      <div class="preview-host" ref={host}>
        <Switch>
          <Match when={preview.blocked()}>
            {(url) => (
              <EmptyState
                class="preview-empty"
                icon={<PreviewIcon />}
                title="This address can't open here"
                body={`${url()} is Tenhand's own address or not a web page, so the preview won't load it.`}
              />
            )}
          </Match>
          <Match when={!target()}>
            <EmptyState
              class="preview-empty"
              icon={<PreviewIcon />}
              title="No dev server yet"
              body="Start the dev server in the terminal, then choose Open preview next to its address."
            />
          </Match>
        </Switch>
      </div>
    </div>
  );
}
