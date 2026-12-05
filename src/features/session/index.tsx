import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { createSignal, onCleanup, Show } from "solid-js";
import { events, executeCommand, toDisposable, type Feature } from "../../core";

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

type Status = "idle" | "running" | "done" | "failed";

const replyText = (message: SdkMessage) =>
  (message.message?.content ?? [])
    .filter((block) => block.type === "text" && block.text)
    .map((block) => block.text)
    .join("\n");

function SessionPane() {
  const [prompt, setPrompt] = createSignal("");
  const [sessionId, setSessionId] = createSignal<string>();
  const [reply, setReply] = createSignal("");
  const [status, setStatus] = createSignal<Status>("idle");
  const [detail, setDetail] = createSignal("");

  const sub = events.on("sidecar.event", ({ payload: event }) => {
    if (event.type === "sidecar.exited" && status() === "running") {
      setStatus("failed");
      setDetail("the sidecar stopped unexpectedly");
      return;
    }
    if (!sessionId() || event.payload.sessionId !== sessionId()) return;
    const message = event.payload.message;

    if (event.type === "session.message" && message?.type === "assistant") {
      const text = replyText(message);
      if (text) setReply((current) => (current ? `${current}\n\n${text}` : text));
    } else if (event.type === "session.message" && message?.type === "result") {
      setDetail(
        message.subtype === "success"
          ? `${message.num_turns} turn(s), ${message.duration_ms} ms`
          : (message.errors ?? []).join("; "),
      );
    } else if (event.type === "session.ended") {
      setStatus(event.payload.reason === "failed" ? "failed" : "done");
      if (event.payload.error) setDetail(event.payload.error);
    }
  });
  onCleanup(() => sub.dispose());

  const send = async (e: SubmitEvent) => {
    e.preventDefault();
    const text = prompt().trim();
    if (!text || status() === "running") return;

    const id = crypto.randomUUID();
    setSessionId(id);
    setReply("");
    setDetail("");
    setStatus("running");
    try {
      await executeCommand("session.start", { sessionId: id, prompt: text });
    } catch (error) {
      setStatus("failed");
      setDetail(String(error));
    }
  };

  return (
    <section class="session">
      <form class="prompt" onSubmit={send}>
        <textarea
          rows={3}
          placeholder="Ask Claude something…"
          value={prompt()}
          onInput={(e) => setPrompt(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) e.currentTarget.form?.requestSubmit();
          }}
        />
        <button type="submit" disabled={status() === "running"}>
          {status() === "running" ? "Running…" : "Send"}
        </button>
      </form>
      <Show when={status() !== "idle"}>
        <p class="muted status">
          {status()}
          <Show when={detail()}> · {detail()}</Show>
        </p>
      </Show>
      <Show when={reply()}>
        <pre class="reply">{reply()}</pre>
      </Show>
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
      run: ({ sessionId, prompt }: { sessionId: string; prompt: string }) =>
        invoke("start_session", { sessionId, prompt }),
    });
    ctx.registerPane({ id: "session", title: "Session", component: SessionPane });
  },
};
