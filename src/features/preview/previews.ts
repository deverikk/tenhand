import { createRoot, createSignal, type Accessor } from "solid-js";
import { Channel, invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { DEVICES, type Device } from "./address";
import { unusual, USUAL, type Look } from "./look";
import type { Drawing } from "./marks";
import { createProblems, type PageProblems, type Problem } from "./problems";

type PreviewEvent =
  | { kind: "loading" | "loaded" | "blocked" | "failed"; url: string }
  | { kind: "history"; url: string; back: boolean; forward: boolean }
  | { kind: "user" }
  | { kind: "picked"; payload: string }
  | { kind: "problem"; problem: Problem };

export type PreviewAction = "back" | "forward" | "reload" | "stop" | "devtools";

/** What pointing at a part of the page takes. */
export interface Pick {
  /** Again on every page the user goes to meanwhile. */
  begin(): void;
  end(): void;
  picked(payload: string): void;
}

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
  look: Accessor<Look>;
  setLook(changes: Partial<Look>): void;
  /** The address last asked for, which the page may have navigated away from since. */
  requested(): string | null;
  /** Loads `url`, creating the webview the first time. */
  open(url: string, bounds: Bounds): void;
  place(bounds: Bounds | null): void;
  onScreen(): boolean;
  act(action: PreviewAction): void;
  /** Sets the webview's zoom and phone emulation, sending only what changed. */
  emulate(zoom: number, phone: boolean): void;
  /** Hides it, keeping a still of the page to show while it wakes again. */
  hide(): void;
  /** True while a sleeping preview is being woken to show again. */
  waking: Accessor<boolean>;
  snapshot: Accessor<string | null>;
  problems: PageProblems;
  picking: Accessor<boolean>;
  startPick(pick: Pick): void;
  stopPick(): void;
  /** The page is held still while the user draws on a picture of it. */
  drawing: Accessor<Drawing | null>;
  setDrawing(drawing: Drawing | null): void;
}

const previews = new Map<string, SessionPreview>();
const wanted = new Map<string, string>();

const report = (what: string) => (error: unknown) => console.error(`[preview] ${what}`, error);

// A failed load also reports that it finished, just before saying it failed.
const FAILED_GRACE = 100;
// Each preview is a renderer process of its own, so one hidden this long is put to sleep.
const SLEEP_MS = 30_000;
// Hiding waits at most this long for a still of the page.
const SNAPSHOT_MS = 150;

const nextFrames = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));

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
  const [look, setLook] = createSignal(USUAL);
  const [waking, setWaking] = createSignal(false);
  const [snapshot, setSnapshot] = createSignal<string | null>(null);
  const problems = createProblems();
  const [pick, setPick] = createSignal<Pick | null>(null);
  const [drawing, setDrawing] = createSignal<Drawing | null>(null);
  const stopPick = () => {
    pick()?.end();
    setPick(null);
  };
  let asleep = false;
  let wakingUp = false;
  let latest: Bounds | null = null;
  let moves = 0;
  let sleepTimer: ReturnType<typeof setTimeout> | undefined;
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

  const sendLook = () =>
    created && invoke("preview_look", { id, look: look() }).catch(report("could not change how the page shows"));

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
        problems.started(event.url);
        return;
      case "problem":
        problems.add(event.problem);
        return;
      case "picked": {
        const done = pick();
        setPick(null);
        done?.picked(event.payload);
        return;
      }
      case "user":
        if (driving()?.sessionId === id) takeBack(id);
        return;
      case "loaded":
        setUrl(event.url);
        setLoading(false);
        clearTimeout(clearFailed);
        clearFailed = setTimeout(() => setFailed(null), FAILED_GRACE);
        pick()?.begin();
    }
  };

  const place = (bounds: Bounds | null) => {
    moves++;
    latest = bounds;
    clearTimeout(sleepTimer);
    if (!bounds) {
      invoke("place_preview", { id, bounds: null }).catch(report("could not hide"));
      if (created && !asleep) {
        sleepTimer = setTimeout(() => {
          asleep = true;
          invoke("suspend_preview", { id }).catch(report("could not put to sleep"));
        }, SLEEP_MS);
      }
      return;
    }
    if (wakingUp) return;
    if (!asleep) {
      invoke("place_preview", { id, bounds }).catch(report("could not move"));
      return;
    }
    // Woken while still hidden, then shown once it has drawn, so it never flashes blank.
    asleep = false;
    wakingUp = true;
    setWaking(true);
    invoke("resume_preview", { id })
      .catch(report("could not wake"))
      .then(nextFrames)
      .then(() => {
        wakingUp = false;
        setWaking(false);
        place(latest);
      });
  };

  return {
    url,
    loading,
    waking,
    snapshot,
    problems,
    picking: () => pick() !== null,
    startPick(next) {
      setPick(next);
      next.begin();
    },
    stopPick,
    drawing,
    setDrawing,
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
    look,
    setLook(changes) {
      setLook((now) => ({ ...now, ...changes }));
      void sendLook();
    },
    requested: () => requested,
    open(next, bounds) {
      // Loading a page wakes the webview, and it's shown at once.
      clearTimeout(sleepTimer);
      asleep = false;
      requested = next;
      setBlocked(null);
      setUrl(next);
      setLoading(true);
      invoke("open_preview", { id, url: next, bounds, onEvent: events })
        .then(() => {
          const first = !created;
          created = true;
          send();
          if (first && unusual(look())) void sendLook();
        })
        .catch(report("could not open"));
    },
    place,
    onScreen: () => latest !== null && created && !asleep && !wakingUp,
    hide() {
      stopPick();
      if (!created || asleep) return place(null);
      const at = ++moves;
      const timeout = new Promise<null>((done) => setTimeout(() => done(null), SNAPSHOT_MS));
      Promise.race([invoke<string | null>("snapshot_preview", { id }), timeout])
        .then((shot) => shot && setSnapshot(shot))
        .catch(report("could not keep a still"))
        // Shown again meanwhile: leave it be.
        .finally(() => at === moves && place(null));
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

/** Only when it was opened before. */
export const openedPreview = (sessionId: string) => previews.get(sessionId);

/** The problems of a preview that was opened, without opening one. */
export const problemsOf = (sessionId: string) => previews.get(sessionId)?.problems;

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

/** Frees every preview's webview, for when the Preview pane is closed. */
export function closeAllPreviews() {
  for (const sessionId of [...previews.keys()]) closePreview(sessionId);
}

export interface Driving {
  sessionId: string;
  /** What Claude is doing right now, e.g. "Clicking New session". */
  label: string;
}

// The frame stays up between Claude's steps instead of flickering off and on.
const DRIVING_LINGER_MS = 1500;

const driveState = createRoot(() => {
  const [driving, setDriving] = createSignal<Driving | null>(null);
  return { driving, setDriving };
});
export const driving = driveState.driving;
const tookBack = new Set<string>();
let lingering: ReturnType<typeof setTimeout> | undefined;

export function startDriving(sessionId: string, label: string) {
  clearTimeout(lingering);
  previews.get(sessionId)?.stopPick();
  driveState.setDriving({ sessionId, label });
}

export function stopDriving(sessionId: string) {
  clearTimeout(lingering);
  lingering = setTimeout(() => {
    if (driving()?.sessionId === sessionId) driveState.setDriving(null);
  }, DRIVING_LINGER_MS);
}

/** The user takes the preview back; Claude is refused it until the user's next message. */
export function takeBack(sessionId: string) {
  tookBack.add(sessionId);
  clearTimeout(lingering);
  if (driving()?.sessionId === sessionId) driveState.setDriving(null);
}

export const tookBackFrom = (sessionId: string) => tookBack.has(sessionId);
export const handBack = (sessionId: string) => tookBack.delete(sessionId);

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
