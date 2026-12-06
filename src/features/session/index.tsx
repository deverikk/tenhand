import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { createSignal, onCleanup, Show } from "solid-js";
import { createStore, produce } from "solid-js/store";
import { events, executeCommand, toDisposable, type Feature } from "../../core";
import { Composer } from "./Composer";
import { MessageList, type Turn } from "./MessageList";
import "./session.css";

export interface SidecarEvent {
  type: string;
  v: number;
  ts: number;
  payload: { sessionId?: string; message?: SdkMessage; reason?: string; error?: string };
}

interface SdkMessage {
  type: string;
  subtype?: string;
  message?: { content?: { type: string; text?: string }[] };
  num_turns?: number;
  duration_ms?: number;
  errors?: string[];
}

declare module "../../core/events" {
  interface EventMap {
    "sidecar.event": SidecarEvent;
  }
}

interface StartSession {
  sessionId: string;
  prompt: string;
  resume: boolean;
}

const replyText = (message: SdkMessage) =>
  (message.message?.content ?? [])
    .filter((block) => block.type === "text" && block.text)
    .map((block) => block.text)
    .join("\n");

const summary = ({ num_turns = 0, duration_ms = 0 }: SdkMessage) =>
  `${num_turns} ${num_turns === 1 ? "turn" : "turns"} · ${(duration_ms / 1000).toFixed(1)} s`;

function SessionPane() {
  const sessionId = crypto.randomUUID();
  let hasHistory = false;
  let scroller: HTMLDivElement | undefined;
  let dock: HTMLDivElement | undefined;

  const [draft, setDraft] = createSignal("");
  const [turns, setTurns] = createStore<Turn[]>([]);
  const running = () => turns.at(-1)?.status === "running";

  const updateLast = (change: (turn: Turn) => void) =>
    setTurns(
      produce((all) => {
        const last = all.at(-1);
        if (last) change(last);
      }),
    );

  const finish = (status: Turn["status"], detail?: string) =>
    updateLast((turn) => {
      if (turn.status !== "running") return;
      turn.status = status;
      if (detail) turn.detail = detail;
      else if (status === "failed" && !turn.detail) turn.detail = "Failed";
    });

  // FLIP: the layout jumps instantly, then the dock is animated from where it was.
  const slideDock = (from: number) => {
    if (!dock || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const offset = from - dock.getBoundingClientRect().top;
    if (!offset) return;
    dock.animate([{ transform: `translateY(${offset}px)` }, { transform: "none" }], {
      duration: 420,
      easing: "cubic-bezier(0.2, 0, 0, 1)",
    });
  };

  const scrollToEnd = () =>
    requestAnimationFrame(() => scroller?.scrollTo({ top: scroller.scrollHeight }));

  const sub = events.on("sidecar.event", ({ payload: event }) => {
    if (event.type === "sidecar.exited") return finish("failed", "The sidecar stopped unexpectedly");
    if (event.payload.sessionId !== sessionId) return;
    const message = event.payload.message;

    if (event.type === "session.message" && message) {
      hasHistory = true;
      if (message.type === "assistant") {
        const text = replyText(message);
        if (text) {
          updateLast((turn) => void turn.replies.push(text));
          scrollToEnd();
        }
      } else if (message.type === "result") {
        updateLast((turn) => {
          turn.detail = message.subtype === "success" ? summary(message) : (message.errors ?? []).join("; ");
        });
      }
    } else if (event.type === "session.ended") {
      finish(event.payload.reason === "failed" ? "failed" : "done", event.payload.error);
    }
  });
  onCleanup(() => sub.dispose());

  const send = async () => {
    const prompt = draft().trim();
    if (!prompt || running()) return;

    const from = dock?.getBoundingClientRect().top;
    setTurns(turns.length, { id: crypto.randomUUID(), prompt, replies: [], status: "running", detail: "" });
    setDraft("");
    if (from !== undefined) slideDock(from);
    scrollToEnd();

    try {
      await executeCommand("session.start", { sessionId, prompt, resume: hasHistory } satisfies StartSession);
    } catch (error) {
      finish("failed", String(error));
    }
  };

  return (
    <section class="session" classList={{ empty: !turns.length }}>
      <div class="scroller" ref={scroller}>
        <div class="column">
          <Show when={turns.length} fallback={<h1 class="intro">What should Claude work on?</h1>}>
            <MessageList turns={turns} />
          </Show>
        </div>
      </div>
      <div class="dock" ref={dock}>
        <div class="column">
          <Composer value={draft()} busy={running()} onInput={setDraft} onSend={send} />
        </div>
      </div>
    </section>
  );
}

export const sessionFeature: Feature = {
  id: "session",
  activate(ctx) {
    const unlisten = listen<SidecarEvent>("sidecar://event", (e) => ctx.events.emit("sidecar.event", e.payload));
    ctx.track(toDisposable(() => void unlisten.then((stop) => stop())));

    ctx.registerCommand({
      id: "session.start",
      title: "Start a session",
      category: "Session",
      run: (args: StartSession) => invoke("start_session", { ...args }),
    });
    ctx.registerPane({ id: "session", title: "Session", component: SessionPane });
  },
};
