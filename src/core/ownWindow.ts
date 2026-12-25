import { emitTo, listen } from "@tauri-apps/api/event";

export interface OwnWindow {
  label: string;
  sessionId: string;
  /** The pane it shows. Without one it shows the whole session. */
  pane: string | null;
}

export const windowLabel = (sessionId: string, pane: string | null) =>
  `own-${sessionId}${pane ? `-${pane}` : ""}`.replace(/[^\w-]/g, "_");

export function readOwnWindow(search: string): OwnWindow | null {
  const params = new URLSearchParams(search);
  const sessionId = params.get("session");
  const pane = params.get("pane");
  return sessionId ? { sessionId, pane, label: windowLabel(sessionId, pane) } : null;
}

/** What this window shows by itself, or null in the main window. */
export const ownWindow = readOwnWindow(globalThis.location?.search ?? "");

// Features add what their windows tell each other via declaration merging on this interface.
export interface WindowMessages {
  run: { id: string; args: unknown; call: number };
  answer: { call: number; result?: unknown; error?: unknown };
}

type Message = { [K in keyof WindowMessages]: { kind: K; body: WindowMessages[K] } }[keyof WindowMessages];
type Envelope = Message & { from: string; to: string };

const CHANNEL = "window://message";
const HERE = ownWindow?.label ?? "main";
const report = (error: unknown) => console.error("[window]", error);

// One at a time, as two calls to the core can overtake each other.
let sending: Promise<unknown> = Promise.resolve();

export function tellWindow<K extends keyof WindowMessages>(to: string, kind: K, body: WindowMessages[K]) {
  sending = sending.then(() => emitTo(to, CHANNEL, { kind, body, from: HERE, to })).catch(report);
}

/** Resolves once everything told so far is on its way. */
export const allTold = () => sending;

const handlers = new Map<string, (body: never, from: string) => void>();

export function onWindowMessage<K extends keyof WindowMessages>(
  kind: K,
  handler: (body: WindowMessages[K], from: string) => void,
) {
  handlers.set(kind, handler as (body: never, from: string) => void);
}

export const listenToWindows = () =>
  listen<Envelope>(
    CHANNEL,
    ({ payload }) => {
      if (payload.to === HERE) handlers.get(payload.kind)?.(payload.body as never, payload.from);
    },
    { target: HERE },
  );

const calls = new Map<number, { resolve(result: never): void; reject(error: unknown): void }>();
let lastCall = 0;

/** Runs a command in the main window, for what a window of its own can't do. */
export function runInMain<Result>(id: string, args: unknown): Promise<Result> {
  if (!calls.size) {
    onWindowMessage("answer", ({ call, result, error }) => {
      const waiting = calls.get(call);
      calls.delete(call);
      if (error !== undefined) waiting?.reject(error);
      else waiting?.resolve(result as never);
    });
  }
  const call = ++lastCall;
  return new Promise<Result>((resolve, reject) => {
    calls.set(call, { resolve, reject });
    tellWindow("main", "run", { id, args, call });
  });
}
