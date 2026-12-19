import { createRoot, createSignal, type Accessor } from "solid-js";
import { Channel, invoke } from "@tauri-apps/api/core";

type PreviewEvent = { kind: "loading" | "loaded" | "blocked"; url: string };

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SessionPreview {
  url: Accessor<string | null>;
  loading: Accessor<boolean>;
  blocked: Accessor<string | null>;
  /** The address last asked for, which the page may have navigated away from since. */
  requested(): string | null;
  /** Loads `url`, creating the webview the first time. */
  open(url: string, bounds: Bounds): void;
  place(bounds: Bounds | null): void;
}

const previews = new Map<string, SessionPreview>();
const wanted = new Map<string, string>();

const report = (what: string) => (error: unknown) => console.error(`[preview] ${what}`, error);

function create(id: string): SessionPreview {
  const [url, setUrl] = createSignal<string | null>(null);
  const [loading, setLoading] = createSignal(false);
  const [blocked, setBlocked] = createSignal<string | null>(null);
  let requested: string | null = null;
  const events = new Channel<PreviewEvent>();
  events.onmessage = (event) => {
    if (event.kind === "blocked") {
      setBlocked(event.url);
      setLoading(false);
      return;
    }
    setBlocked(null);
    setUrl(event.url);
    setLoading(event.kind === "loading");
  };

  return {
    url,
    loading,
    blocked,
    requested: () => requested,
    open(next, bounds) {
      requested = next;
      setBlocked(null);
      setUrl(next);
      setLoading(true);
      invoke("open_preview", { id, url: next, bounds, onEvent: events }).catch(report("could not open"));
    },
    place(bounds) {
      invoke("place_preview", { id, bounds }).catch(report("could not move"));
    },
  };
}

export function previewFor(sessionId: string) {
  let preview = previews.get(sessionId);
  if (!preview) previews.set(sessionId, (preview = create(sessionId)));
  return preview;
}

/** Asks the session's preview to load `url` the next time it is on screen. */
export function want(sessionId: string, url: string) {
  wanted.set(sessionId, url);
  setRequests((n) => n + 1);
}

export function takeWanted(sessionId: string) {
  const url = wanted.get(sessionId);
  wanted.delete(sessionId);
  return url;
}

const [requests, setRequests] = createSignal(0);
export const wantRequests = requests;

export function closePreview(sessionId: string) {
  if (!previews.delete(sessionId)) return;
  invoke("close_preview", { id: sessionId }).catch(report("could not close"));
}

// The preview is a native webview drawn above the whole app, so it steps aside while anything
// floats over the panes.
const OVERLAYS = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], .dv-tab-ghost-drag';

export const overlayOpen = createRoot(() => {
  const [open, setOpen] = createSignal(false);
  let queued = false;
  const check = () => {
    queued = false;
    setOpen(document.querySelector(OVERLAYS) !== null);
  };
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(check);
  }).observe(document.body, { childList: true, subtree: true });
  return open;
});
