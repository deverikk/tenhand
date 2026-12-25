import { invoke } from "@tauri-apps/api/core";
import { createEffect, createMemo, createSignal, on, onCleanup } from "solid-js";
import { events } from "../../core";
import { adjusted, percentOf } from "./context";
import type { ContextReading } from "./protocol";
import { runs } from "./runs";

interface SavedContext {
  reading: ContextReading | null;
  readAt: number | null;
  off: string[];
}

const SETTLE_MS = 800;

// A new session starts with the same instructions and tools as the last one in its folder.
const unstarted = new Map<string, ContextReading>();

export type SessionContext = ReturnType<typeof createSessionContext>;

export function createSessionContext(props: {
  sessionId: string;
  saved: boolean;
  /** Null until it is known where the session works. */
  cwd(): string | null;
  model(): string | null;
  /** The chosen model's window, when known. */
  window(): number | undefined;
  /** Whether the session may have grown outside Tenhand since it was last read. */
  outdated(): boolean;
}) {
  const { sessionId } = props;
  const [reading, setReading] = createSignal<ContextReading | null>(null);
  const [readAt, setReadAt] = createSignal<number | null>(null);
  const [off, setOff] = createSignal<string[]>([]);
  const [loaded, setLoaded] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal("");

  const run = () => runs.get(sessionId);
  const running = () => runs.running(sessionId);
  const started = () => props.saved || !!run()?.hasHistory || running();
  const newKey = () => `${props.cwd() ?? ""}|${props.model() ?? ""}`;

  void invoke<SavedContext>("session_context", { sessionId })
    .then((kept) => {
      if (!reading()) {
        setReading(kept.reading);
        setReadAt(kept.readAt);
      }
      setOff(kept.off);
    })
    .catch(() => {})
    .finally(() => setLoaded(true));

  const read = async (reconnect?: string) => {
    const cwd = props.cwd();
    if (busy() || cwd === null) return;
    setBusy(true);
    setError("");
    const request = { sessionId, cwd: cwd || null, resume: started(), model: props.model(), reconnect };
    await invoke("read_context", { request }).catch((reason) => {
      setBusy(false);
      setError(String(reason));
    });
  };

  const sub = events.on("sidecar.event", ({ payload: event }) => {
    if (event.type === "session.context" && event.payload.sessionId === sessionId) {
      setBusy(false);
      setReading(event.payload.reading);
      setReadAt(Date.now());
      if (!started()) unstarted.set(newKey(), event.payload.reading);
    } else if (event.type === "error") {
      const { command, message } = event.payload;
      if (typeof command !== "object" || command.type !== "context.read" || command.sessionId !== sessionId) return;
      setBusy(false);
      setError(message);
    } else if (event.type === "session.ended" && event.payload.sessionId === sessionId && run()?.filled) {
      void read();
    } else if (event.type === "sidecar.exited") setBusy(false);
  });
  onCleanup(() => sub.dispose());

  let timer: ReturnType<typeof setTimeout> | undefined;
  const readSoon = () => {
    clearTimeout(timer);
    timer = setTimeout(() => !running() && void read(), SETTLE_MS);
  };
  onCleanup(() => clearTimeout(timer));

  createEffect(
    on([loaded, props.cwd, () => (started() ? "" : props.model())], () => {
      if (!loaded() || props.cwd() === null || running()) return;
      if (started()) {
        if (!reading() || props.outdated()) readSoon();
        return;
      }
      const known = unstarted.get(newKey());
      setReading(known ?? null);
      if (!known) readSoon();
    }),
  );

  /** What fills the session with its next message, leaving out what was turned off since the reading. */
  const now = createMemo(() => {
    const last = reading();
    if (!last) return null;
    const next = adjusted(last, off(), props.window());
    const filled = run()?.filled;
    return filled ? { ...next, used: filled } : next;
  });

  return {
    reading: now,
    /** Tokens per connector before any was turned off. */
    connectors: () => reading()?.connectors ?? [],
    servers: () => reading()?.servers ?? [],
    percent: () => {
      const last = now();
      return last && percentOf(last.used, last.max);
    },
    /** Following a reply, so only the total is current. */
    following: () => !!run()?.filled,
    started,
    running,
    readAt,
    busy,
    error,
    off,
    read,
    async turn(name: string, on: boolean) {
      setOff(await invoke<string[]>("turn_connector", { sessionId, name, on }));
    },
  };
}
