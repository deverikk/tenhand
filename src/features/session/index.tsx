import { invoke } from "@tauri-apps/api/core";
import { homeDir } from "@tauri-apps/api/path";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { listen } from "@tauri-apps/api/event";
import { createEffect, createSignal, onCleanup, onMount, Show } from "solid-js";
import { createStore, produce } from "solid-js/store";
import { events, executeCommand, toDisposable, type Feature } from "../../core";
import { Banner, type Notice } from "./Banner";
import { Composer } from "./Composer";
import { FolderMenu } from "./FolderMenu";
import {
  folderName,
  hasFolder,
  loadPinnedFolders,
  loadRecentFolders,
  loadSelectedFolder,
  MAX_RECENT,
  savePinnedFolders,
  saveRecentFolders,
  saveSelectedFolder,
  without,
} from "./folders";
import { MessageList, type Turn } from "./MessageList";
import type { ThinkingBlock } from "./Thinking";
import type { ToolCall } from "./ToolCard";
import { toolSummary } from "./tools";
import "./session.css";

export interface SidecarEvent {
  type: string;
  v: number;
  ts: number;
  payload: {
    sessionId?: string;
    message?: SdkMessage;
    reason?: string;
    error?: string | null;
    restarting?: boolean;
    command?: { type?: string; sessionId?: string };
  };
}

interface ContentBlock {
  type: string;
  text?: string;
  thinking?: string;
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
  tool_use_id?: string;
  is_error?: boolean;
  content?: string | ContentBlock[];
}

interface StreamEvent {
  type: string;
  content_block?: ContentBlock;
  delta?: { type: string; text?: string; thinking?: string };
}

interface SdkMessage {
  type: string;
  subtype?: string;
  cwd?: string;
  parent_tool_use_id?: string | null;
  event?: StreamEvent;
  message?: { content?: ContentBlock[] | string };
  num_turns?: number;
  duration_ms?: number;
  errors?: string[];
}

declare module "../../core/events" {
  interface EventMap {
    "sidecar.event": SidecarEvent;
  }
}

interface StopSession {
  sessionId: string;
}

interface StartSession {
  sessionId: string;
  cwd: string | null;
  prompt: string;
  resume: boolean;
}

const contentBlocks = (message: SdkMessage) => {
  const content = message.message?.content;
  return Array.isArray(content) ? content : [];
};

const resultText = (content: ContentBlock["content"]) =>
  typeof content === "string"
    ? content
    : (content ?? []).map((block) => (block.type === "text" ? (block.text ?? "") : `[${block.type}]`)).join("\n");

const findTool = (turn: Turn, id?: string) =>
  turn.items.find((item): item is ToolCall => item.kind === "tool" && item.id === id);

const liveThinking = (turn: Turn) => {
  const last = turn.items.at(-1);
  return last?.kind === "thinking" && last.live ? last : undefined;
};

const endThinking = (block: ThinkingBlock) => {
  block.live = false;
  block.seconds = Math.max(1, Math.round((Date.now() - block.startedAt) / 1000));
};

const summary = ({ num_turns = 0, duration_ms = 0 }: SdkMessage) =>
  `${num_turns} ${num_turns === 1 ? "turn" : "turns"} · ${(duration_ms / 1000).toFixed(1)} s`;

const PIN_THRESHOLD = 48;
const SCROLL_UP_KEYS = new Set(["ArrowUp", "PageUp", "Home"]);
const SCROLL_DOWN_KEYS = new Set(["ArrowDown", "PageDown", "End", " "]);

function SessionPane() {
  const sessionId = crypto.randomUUID();
  let scroller: HTMLDivElement | undefined;
  let intent: "down" | "up" | "drag" = "down";
  let dock: HTMLDivElement | undefined;
  let intro: HTMLHeadingElement | undefined;
  let input: HTMLTextAreaElement | undefined;

  const [draft, setDraft] = createSignal("");
  let composer: HTMLFormElement | undefined;
  const [pinnedFolders, setPinnedFolders] = createSignal(loadPinnedFolders());
  const [recent, setRecent] = createSignal(loadRecentFolders());
  const [folder, setFolder] = createSignal(loadSelectedFolder(pinnedFolders()[0] ?? recent()[0] ?? ""));
  const [dropFolder, setDropFolder] = createSignal("");
  createEffect(() => saveSelectedFolder(folder()));
  createEffect(() => savePinnedFolders(pinnedFolders()));
  createEffect(() => saveRecentFolders(recent()));
  const [home, setHome] = createSignal("");
  const [hasHistory, setHasHistory] = createSignal(false);
  const [workingIn, setWorkingIn] = createSignal("");
  const [turns, setTurns] = createStore<Turn[]>([]);
  const [stopping, setStopping] = createSignal(false);
  const [notice, setNotice] = createSignal<Notice | null>(null);
  const running = () => turns.at(-1)?.status === "running";

  const updateLast = (change: (turn: Turn) => void) =>
    setTurns(
      produce((all) => {
        const last = all.at(-1);
        if (last) change(last);
      }),
    );

  const finish = (status: Turn["status"], detail?: string) => {
    setStopping(false);
    updateLast((turn) => {
      if (turn.status !== "running") return;
      if (turn.streaming) turn.items.push({ kind: "text", text: turn.streaming });
      turn.streaming = "";
      for (const item of turn.items) {
        if (item.kind === "tool" && item.status === "running") item.status = status === "done" ? "done" : "failed";
        if (item.kind === "thinking" && item.live) endThinking(item);
      }
      turn.status = status;
      if (detail) turn.detail = detail;
      else if (status === "failed" && !turn.detail) turn.detail = "Failed";
    });
  };

  // The heading unmounts on send, so a fixed copy fades out in its place.
  const fadeOutIntro = () => {
    if (!intro?.isConnected || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const { left, top, width } = intro.getBoundingClientRect();
    const ghost = intro.cloneNode(true) as HTMLElement;
    Object.assign(ghost.style, {
      position: "fixed",
      left: `${left}px`,
      top: `${top}px`,
      width: `${width}px`,
      margin: "0",
      pointerEvents: "none",
    });
    ghost.setAttribute("aria-hidden", "true");
    document.body.append(ghost);
    ghost
      .animate([{ opacity: 1 }, { opacity: 0, transform: "translateY(-8px)" }], {
        duration: 220,
        easing: "ease-out",
        fill: "forwards",
      })
      .finished.finally(() => ghost.remove());
  };

  const slideDock = (from: number) => {
    if (!dock || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const offset = from - dock.getBoundingClientRect().top;
    if (!offset) return;
    dock.animate([{ transform: `translateY(${offset}px)` }, { transform: "none" }], {
      duration: 420,
      easing: "cubic-bezier(0.2, 0, 0, 1)",
    });
  };

  const [pinned, setPinned] = createSignal(true);
  const distanceFromEnd = () => (scroller ? scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight : 0);

  // Follow scrolls fire scroll events a frame late, so only the user's last input decides re-pinning.
  const release = (next: typeof intent) => {
    intent = next;
    if (scroller && scroller.scrollTop > 0) setPinned(false);
  };

  const pinIfAtEnd = () => {
    if (distanceFromEnd() < PIN_THRESHOLD) setPinned(true);
  };

  const onScroll = () => {
    if (intent === "down") pinIfAtEnd();
  };

  const onWheel = (e: WheelEvent) => {
    if (e.deltaY < 0) release("up");
    else intent = "down";
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (SCROLL_UP_KEYS.has(e.key)) release("up");
    else if (SCROLL_DOWN_KEYS.has(e.key)) intent = "down";
  };

  const onPointerDown = (e: PointerEvent) => {
    if (e.target !== scroller) return;
    release("drag");
    addEventListener("pointerup", endDrag, { once: true });
  };

  const endDrag = () => {
    intent = "down";
    pinIfAtEnd();
  };

  const jumpToEnd = () => {
    intent = "down";
    setPinned(true);
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
  };

  const followEnd = () => {
    if (pinned() && scroller) scroller.scrollTop = scroller.scrollHeight;
  };

  const upsertTool = (turn: Turn, { id = "", name = "", input }: ContentBlock) => {
    const summary = toolSummary(name, input, workingIn());
    const existing = findTool(turn, id);
    const hasInput = input && Object.keys(input).length > 0;
    if (!existing)
      turn.items.push({ kind: "tool", id, name, summary, status: "running", input: hasInput ? input : undefined });
    else if (hasInput) Object.assign(existing, { summary, input });
  };

  // Each finished text block arrives right after its deltas, so `streaming` holds only the current block.
  const applyStreamEvent = (event?: StreamEvent) => {
    const block = event?.type === "content_block_start" ? event.content_block : undefined;
    if (block?.type === "text") {
      updateLast((turn) => void (turn.streaming = ""));
    } else if (block?.type === "tool_use") {
      updateLast((turn) => upsertTool(turn, block));
    } else if (block?.type === "thinking") {
      updateLast((turn) =>
        turn.items.push({ kind: "thinking", id: crypto.randomUUID(), text: "", live: true, startedAt: Date.now() }),
      );
    } else if (event?.type === "content_block_delta" && event.delta?.type === "text_delta" && event.delta.text) {
      const text = event.delta.text;
      updateLast((turn) => void (turn.streaming += text));
    } else if (
      event?.type === "content_block_delta" &&
      event.delta?.type === "thinking_delta" &&
      event.delta.thinking
    ) {
      const text = event.delta.thinking;
      updateLast((turn) => {
        const thinking = liveThinking(turn);
        if (thinking) thinking.text += text;
      });
    } else if (event?.type === "content_block_stop") {
      updateLast((turn) => {
        const thinking = liveThinking(turn);
        if (thinking) endThinking(thinking);
      });
    }
  };

  const reconnecting = (): Notice => ({
    source: "sidecar",
    tone: "info",
    message: "Lost the connection to Claude Code. Reconnecting…",
  });

  const disconnected = (error?: string | null): Notice => ({
    source: "sidecar",
    tone: "error",
    message: error ? `Couldn't reconnect to Claude Code: ${error}` : "Couldn't reconnect to Claude Code.",
    action: { label: "Retry", run: retry },
  });

  const sessionFailed = (message: string) => setNotice({ source: "session", tone: "error", message });

  async function retry() {
    setNotice(reconnecting());
    try {
      await executeCommand("sidecar.restart");
    } catch (error) {
      setNotice(disconnected(String(error)));
    }
  }

  onMount(async () => {
    homeDir().then(setHome, () => {});
    try {
      if ((await executeCommand("sidecar.status")) === "stopped") setNotice(disconnected());
    } catch {
      setNotice(disconnected());
    }
  });

  const sub = events.on("sidecar.event", ({ payload: event }) => {
    const { payload } = event;
    if (event.type === "sidecar.ready") {
      if (notice()?.source === "sidecar") setNotice(null);
      return;
    }
    if (event.type === "sidecar.exited") {
      finish("failed", "The connection to Claude Code was lost");
      setNotice(payload.restarting ? reconnecting() : disconnected(payload.error));
      return;
    }
    if (event.type === "error") {
      if (payload.command?.type !== "session.start" || payload.command.sessionId !== sessionId) return;
      const { message } = payload as { message?: unknown };
      const text = typeof message === "string" ? message : "Claude Code could not start this reply.";
      finish("failed", text);
      sessionFailed(text);
      return;
    }
    if (payload.sessionId !== sessionId) return;
    const message = event.payload.message;

    if (event.type === "session.message" && message) {
      setHasHistory(true);
      if (message.parent_tool_use_id) return;
      if (message.type === "system" && message.subtype === "init" && message.cwd) {
        setWorkingIn(message.cwd);
      } else if (message.type === "stream_event") {
        applyStreamEvent(message.event);
      } else if (message.type === "assistant") {
        updateLast((turn) => {
          for (const block of contentBlocks(message)) {
            if (block.type === "text" && block.text) {
              turn.items.push({ kind: "text", text: block.text });
              turn.streaming = "";
            } else if (block.type === "tool_use") {
              upsertTool(turn, block);
            } else if (block.type === "thinking") {
              const last = turn.items.at(-1);
              if (last?.kind === "thinking") {
                if (last.live) endThinking(last);
                if (block.thinking) last.text = block.thinking;
              } else if (block.thinking) {
                turn.items.push({
                  kind: "thinking",
                  id: crypto.randomUUID(),
                  text: block.thinking,
                  live: false,
                  startedAt: Date.now(),
                });
              }
            }
          }
        });
      } else if (message.type === "user") {
        updateLast((turn) => {
          for (const block of contentBlocks(message)) {
            const tool = block.type === "tool_result" ? findTool(turn, block.tool_use_id) : undefined;
            if (!tool) continue;
            tool.status = block.is_error ? "failed" : "done";
            tool.output = resultText(block.content);
          }
        });
      } else if (message.type === "result") {
        updateLast((turn) => {
          turn.detail = message.subtype === "success" ? summary(message) : (message.errors ?? []).join("; ");
        });
      }
    } else if (event.type === "session.ended") {
      const { reason, error } = event.payload;
      if (reason === "stopped") finish("stopped", "Stopped");
      else finish(reason === "failed" ? "failed" : "done", error ?? undefined);
      if (reason === "failed") sessionFailed(error ?? "Claude Code stopped with an error.");
    }
  });
  onCleanup(() => sub.dispose());

  const selectFolder = (path: string) => {
    if (hasHistory() || running()) return;
    setFolder(path);
    if (!hasFolder(pinnedFolders(), path))
      setRecent((folders) => [path, ...without(folders, path)].slice(0, MAX_RECENT));
    input?.focus();
  };

  const forgetFolders = (paths: string[]) => {
    const keep = (folders: string[]) => folders.filter((other) => !hasFolder(paths, other));
    setPinnedFolders(keep);
    setRecent(keep);
    if (hasFolder(paths, folder())) setFolder("");
  };

  const togglePin = (path: string) => {
    if (hasFolder(pinnedFolders(), path)) {
      setPinnedFolders((folders) => without(folders, path));
      setRecent((folders) => [path, ...without(folders, path)].slice(0, MAX_RECENT));
    } else {
      setPinnedFolders((folders) => [...folders, path]);
      setRecent((folders) => without(folders, path));
    }
  };

  const overComposer = ({ x, y }: { x: number; y: number }) => {
    const box = composer?.getBoundingClientRect();
    const [left, top] = [x / devicePixelRatio, y / devicePixelRatio];
    return !!box && left >= box.left && left <= box.right && top >= box.top && top <= box.bottom;
  };

  // The webview gets dropped paths only through Tauri's drag events, not the DOM ones.
  onMount(() => {
    let candidate = "";
    const stopListening = getCurrentWebview().onDragDropEvent(async ({ payload }) => {
      if (payload.type === "enter") {
        candidate = "";
        if (payload.paths.length !== 1 || hasHistory() || running()) return;
        const [path] = payload.paths;
        const [isFolder] = await executeCommand<boolean[]>("session.foldersExist", { paths: [path] });
        if (isFolder) candidate = path;
        setDropFolder(candidate && overComposer(payload.position) ? candidate : "");
      } else if (payload.type === "over") {
        setDropFolder(candidate && overComposer(payload.position) ? candidate : "");
      } else {
        if (payload.type === "drop" && candidate && overComposer(payload.position)) selectFolder(candidate);
        candidate = "";
        setDropFolder("");
      }
    });
    onCleanup(() => void stopListening.then((stop) => stop()));
  });

  const chooseFolder = async () => {
    const picked = await executeCommand<string | null>("session.chooseFolder", { defaultPath: folder() || undefined });
    if (picked) selectFolder(picked);
    else input?.focus();
  };

  const send = async () => {
    const prompt = draft().trim();
    if (!prompt || running()) return;

    const from = dock?.getBoundingClientRect().top;
    fadeOutIntro();
    setTurns(turns.length, {
      id: crypto.randomUUID(),
      prompt,
      items: [],
      streaming: "",
      status: "running",
      detail: "",
    });
    setDraft("");
    if (notice()?.source === "session") setNotice(null);
    if (from !== undefined) slideDock(from);
    jumpToEnd();

    try {
      await executeCommand("session.start", {
        sessionId,
        cwd: folder() || null,
        prompt,
        resume: hasHistory(),
      } satisfies StartSession);
    } catch (error) {
      finish("failed", String(error));
      sessionFailed(String(error));
    }
  };

  const stop = async () => {
    if (!running() || stopping()) return;
    setStopping(true);
    try {
      await executeCommand("session.stop", { sessionId } satisfies StopSession);
    } catch {
      setStopping(false);
    }
  };

  return (
    <section class="session" classList={{ empty: !turns.length }}>
      <div
        class="scroller"
        ref={scroller}
        onScroll={onScroll}
        onWheel={onWheel}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onTouchMove={() => release("drag")}
        onTouchEnd={endDrag}
      >
        <div class="column">
          <Show
            when={turns.length}
            fallback={
              <h1 class="intro" ref={intro}>
                What should Claude work on?
              </h1>
            }
          >
            <MessageList turns={turns} scroller={() => scroller} onLayout={followEnd} />
          </Show>
        </div>
      </div>
      <div class="dock" ref={dock}>
        <Show when={turns.length && !pinned()}>
          <button type="button" class="jump" onClick={jumpToEnd}>
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M8 3v10M3.5 8.5 8 13l4.5-4.5" />
            </svg>
            Latest
          </button>
        </Show>
        <div class="column">
          <Show when={notice()}>{(current) => <Banner notice={current()} onDismiss={() => setNotice(null)} />}</Show>
          <Composer
            value={draft()}
            busy={running()}
            stopping={stopping()}
            onInput={setDraft}
            onSend={send}
            onStop={stop}
            textareaRef={(el) => (input = el)}
            formRef={(el) => (composer = el)}
            dropHint={dropFolder() && `Work in ${folderName(dropFolder())}`}
            tools={
              <FolderMenu
                folder={folder()}
                pinned={pinnedFolders()}
                recent={recent()}
                home={home()}
                locked={hasHistory() || running()}
                checkFolders={(paths) => executeCommand<boolean[]>("session.foldersExist", { paths })}
                onSelect={selectFolder}
                onClear={() => {
                  setFolder("");
                  input?.focus();
                }}
                onBrowse={chooseFolder}
                onForget={forgetFolders}
                onTogglePin={togglePin}
                onClearRecent={() => setRecent([])}
                sessionPath={workingIn() || folder()}
                onReveal={() => void executeCommand("session.revealFolder", { path: workingIn() || folder() })}
                onCopy={() => navigator.clipboard.writeText(workingIn() || folder())}
              />
            }
          />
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
    ctx.registerCommand({
      id: "session.stop",
      title: "Stop the running reply",
      category: "Session",
      run: (args: StopSession) => invoke("stop_session", { ...args }),
    });
    ctx.registerCommand({
      id: "session.chooseFolder",
      title: "Choose the working folder",
      category: "Session",
      run: ({ defaultPath }: { defaultPath?: string } = {}) =>
        open({ directory: true, title: "Choose the folder Claude works in", defaultPath }),
    });
    ctx.registerCommand({
      id: "session.foldersExist",
      title: "Check which folders exist",
      category: "Session",
      run: ({ paths }: { paths: string[] }) => invoke<boolean[]>("folders_exist", { paths }),
    });
    ctx.registerCommand({
      id: "session.revealFolder",
      title: "Show the working folder in File Explorer",
      category: "Session",
      run: ({ path }: { path: string }) => revealItemInDir(path),
    });
    ctx.registerCommand({
      id: "sidecar.restart",
      title: "Restart the Claude Code connection",
      category: "Session",
      run: () => invoke("restart_sidecar"),
    });
    ctx.registerCommand({
      id: "sidecar.status",
      title: "Check the Claude Code connection",
      category: "Session",
      run: () => invoke<string>("sidecar_status"),
    });
    ctx.registerPane({ id: "session", title: "Session", component: SessionPane });
  },
};
