import { createRoot, createSignal, type Accessor } from "solid-js";
import { Channel, invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { DEVICES, type Device } from "./address";

type PreviewEvent =
  | { kind: "loading" | "loaded" | "blocked" | "failed"; url: string }
  | { kind: "history"; url: string; back: boolean; forward: boolean };

export type PreviewAction = "back" | "forward" | "reload" | "stop" | "devtools";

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
  /** The address nothing answered at, while its error is showing. */
  failed: Accessor<string | null>;
  canGoBack: Accessor<boolean>;
  canGoForward: Accessor<boolean>;
  device: Accessor<Device>;
  setDevice(device: Device): void;
  rotated: Accessor<boolean>;
  setRotated(rotated: boolean): void;
  zoom: Accessor<number>;
  setZoom(zoom: number): void;
  /** The address last asked for, which the page may have navigated away from since. */
  requested(): string | null;
  /** Loads `url`, creating the webview the first time. */
  open(url: string, bounds: Bounds): void;
  place(bounds: Bounds | null): void;
  act(action: PreviewAction): void;
  /** Sets the webview's zoom and phone emulation, sending only what changed. */
  emulate(zoom: number, phone: boolean): void;
}

const previews = new Map<string, SessionPreview>();
const wanted = new Map<string, string>();

const report = (what: string) => (error: unknown) => console.error(`[preview] ${what}`, error);

// A failed load also reports that it finished, just before saying it failed.
const FAILED_GRACE = 100;

function create(id: string): SessionPreview {
  const [url, setUrl] = createSignal<string | null>(null);
  const [loading, setLoading] = createSignal(false);
  const [blocked, setBlocked] = createSignal<string | null>(null);
  const [failed, setFailed] = createSignal<string | null>(null);
  const [canGoBack, setCanGoBack] = createSignal(false);
  const [canGoForward, setCanGoForward] = createSignal(false);
  const [device, setDevice] = createSignal(DEVICES[0]);
  const [rotated, setRotated] = createSignal(false);
  const [zoom, setZoom] = createSignal(1);
  let requested: string | null = null;
  let created = false;
  let desired = { zoom: 1, phone: false };
  let sent = { zoom: 1, phone: false };
  let clearFailed: ReturnType<typeof setTimeout> | undefined;

  const send = () => {
    if (!created || (desired.zoom === sent.zoom && desired.phone === sent.phone)) return;
    const phoneChanged = desired.phone !== sent.phone;
    sent = desired;
    invoke("preview_emulate", { id, zoom: desired.zoom, phone: desired.phone })
      // A new user agent only reaches the server on the next load.
      .then(() => phoneChanged && invoke("preview_action", { id, action: "reload" }))
      .catch(report("could not change the size"));
  };

  const events = new Channel<PreviewEvent>();
  events.onmessage = (event) => {
    switch (event.kind) {
      case "blocked":
        setBlocked(event.url);
        setLoading(false);
        return;
      case "failed":
        clearTimeout(clearFailed);
        setFailed(event.url);
        setLoading(false);
        return;
      case "history":
        setUrl(event.url);
        setCanGoBack(event.back);
        setCanGoForward(event.forward);
        return;
      case "loading":
        setBlocked(null);
        setUrl(event.url);
        setLoading(true);
        return;
      case "loaded":
        setUrl(event.url);
        setLoading(false);
        clearTimeout(clearFailed);
        clearFailed = setTimeout(() => setFailed(null), FAILED_GRACE);
    }
  };

  return {
    url,
    loading,
    blocked,
    failed,
    canGoBack,
    canGoForward,
    device,
    setDevice,
    rotated,
    setRotated,
    zoom,
    setZoom,
    requested: () => requested,
    open(next, bounds) {
      requested = next;
      setBlocked(null);
      setUrl(next);
      setLoading(true);
      invoke("open_preview", { id, url: next, bounds, onEvent: events })
        .then(() => {
          created = true;
          send();
        })
        .catch(report("could not open"));
    },
    place(bounds) {
      invoke("place_preview", { id, bounds }).catch(report("could not move"));
    },
    act(action) {
      if (action === "reload") setLoading(true);
      invoke("preview_action", { id, action }).catch(report(`could not ${action}`));
    },
    emulate(zoom, phone) {
      desired = { zoom, phone };
      send();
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

/** Windows' display scale, without the app's own zoom that `devicePixelRatio` also holds. */
export const screenScale = createRoot(() => {
  const [scale, setScale] = createSignal(window.devicePixelRatio);
  const current = getCurrentWindow();
  current.scaleFactor().then(setScale, report("could not read the display scale"));
  void current.onScaleChanged(({ payload }) => setScale(payload.scaleFactor));
  return scale;
});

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
