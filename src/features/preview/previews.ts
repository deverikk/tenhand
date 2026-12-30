import { createRoot, createSignal, type Accessor } from "solid-js";
import { Channel, invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { openUrl } from "@tauri-apps/plugin-opener";
import { awayBounds, DEVICES, type Bounds, type Device } from "./address";
import { driving } from "./driving";
import { unusual, USUAL, type Look } from "./look";
import type { Drawing } from "./marks";
import { createProblems, type PageProblems, type Problem } from "./problems";

type PreviewEvent =
  | { kind: "loading" | "loaded" | "blocked" | "failed" | "window"; url: string }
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

export type { Bounds };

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
  /** Loads `url` out of sight, creating the webview the first time. */
  openAway(url: string): void;
  /** Keeps it awake and laid out while it isn't on screen, until `rest`. */
  stayAwake(): void;
  rest(): void;
  /** The window of its own that the page last asked for while Claude used it. */
  takeWindow(): string | null;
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

const FRAMES_MS = 250;

// No frames come while Tenhand itself is out of sight.
const nextFrames = () =>
  new Promise((done) => {
    requestAnimationFrame(() => requestAnimationFrame(done));
    setTimeout(done, FRAMES_MS);
  });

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
  let away = false;
  let lastRoom: { width: number; height: number } | null = null;
  let askedWindow: string | null = null;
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
        if (driving.of(id)) takeBack(id);
        return;
      case "window":
        if (driving.of(id)) askedWindow = event.url;
        else openUrl(event.url).catch(report("could not open the browser"));
        return;
      case "loaded":
        setUrl(event.url);
        setLoading(false);
        clearTimeout(clearFailed);
        clearFailed = setTimeout(() => setFailed(null), FAILED_GRACE);
        pick()?.begin();
    }
  };

  const outOfSight = () => {
    desired = { zoom: zoom(), phone: device().phone };
    send();
    return awayBounds(device(), rotated(), lastRoom, screenScale());
  };

  const place = (shown: Bounds | null) => {
    moves++;
    latest = shown;
    if (shown && device().id === "responsive") {
      const shrunk = (desired.zoom / zoom()) * screenScale();
      lastRoom = { width: shown.width / shrunk, height: shown.height / shrunk };
    }
    clearTimeout(sleepTimer);
    const bounds = shown ?? (away ? outOfSight() : null);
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

  const layOutAway = () => {
    if (away && !latest && created) place(null);
  };

  const open = (next: string, bounds: Bounds) => {
    // Loading a page wakes the webview, and it's shown at once.
    clearTimeout(sleepTimer);
    asleep = false;
    requested = next;
    setBlocked(null);
    setUrl(next);
    setLoading(true);
    return invoke("open_preview", { id, url: next, bounds, onEvent: events })
      .then(() => {
        const first = !created;
        created = true;
        send();
        if (first && unusual(look())) void sendLook();
      })
      .catch(report("could not open"));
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
    setDevice(next) {
      setDevice(next);
      layOutAway();
    },
    rotated,
    setRotated(next) {
      setRotated(next);
      layOutAway();
    },
    zoom,
    setZoom,
    look,
    setLook(changes) {
      setLook((now) => ({ ...now, ...changes }));
      void sendLook();
    },
    requested: () => requested,
    open: (next, bounds) => void open(next, bounds),
    place,
    openAway(next) {
      away = true;
      // The user may have come to look while the webview was being made.
      void open(next, outOfSight()).then(() => latest && place(latest));
    },
    stayAwake() {
      if (away) return;
      away = true;
      layOutAway();
    },
    rest() {
      if (!away) return;
      away = false;
      if (created) {
        const params = { enabled: false };
        invoke("preview_cdp", { id, method: "Emulation.setFocusEmulationEnabled", params }).catch(
          report("could not take the focus back"),
        );
      }
      if (!latest) place(null);
    },
    takeWindow() {
      const asked = askedWindow;
      askedWindow = null;
      return asked;
    },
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

/** Frees the previews' webviews when the Preview pane is closed, except those Claude goes on using. */
export function closeAllPreviews() {
  for (const sessionId of [...previews.keys()]) if (!driving.uses(sessionId)) closePreview(sessionId);
}

// The frame stays up between Claude's steps instead of flickering off and on.
const DRIVING_LINGER_MS = 1500;

const tookBack = new Set<string>();
const lingering = new Map<string, ReturnType<typeof setTimeout>>();

/** `label` is what Claude is doing right now, e.g. "Clicking New session". */
export function startDriving(sessionId: string, label: string) {
  clearTimeout(lingering.get(sessionId));
  previews.get(sessionId)?.stopPick();
  driving.start(sessionId, label);
}

export function stopDriving(sessionId: string) {
  clearTimeout(lingering.get(sessionId));
  lingering.set(
    sessionId,
    setTimeout(() => letGo(sessionId), DRIVING_LINGER_MS),
  );
}

function letGo(sessionId: string) {
  clearTimeout(lingering.get(sessionId));
  lingering.delete(sessionId);
  driving.stop(sessionId);
  previews.get(sessionId)?.rest();
}

/** The user takes the preview back; Claude is refused it until the user's next message. */
export function takeBack(sessionId: string) {
  tookBack.add(sessionId);
  letGo(sessionId);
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
