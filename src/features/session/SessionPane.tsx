import { homeDir } from "@tauri-apps/api/path";
import { createEffect, createSignal, onCleanup, onMount, Show } from "solid-js";
import { createStore, produce } from "solid-js/store";
import { events, executeCommand } from "../../core";
import { SelectMenu } from "../../ui/SelectMenu";
import { Banner, type Notice } from "./Banner";
import { Composer } from "./Composer";
import { current, type SessionStart } from "./current";
import { DEFAULT_EFFORT, effortLabel, effortLevel, effortLevels, effortMenuOptions, type EffortChoice } from "./effort";
import type {
  LoadHistory,
  OpenedSession,
  RespondPermission,
  SetEffort,
  SetMode,
  SetModel,
  StartSession,
  StopSession,
} from "./feature";
import { createFolderDrop } from "./folderDrop";
import { FolderMenu } from "./FolderMenu";
import { baseName, projectFolder } from "./paths";
import { createFolderState, currentProject } from "./folderState";
import { MessageList } from "./MessageList";
import { applyMessage, finishTurn, newTurn, turnsFromHistory, type Turn, type TurnStatus } from "./messages";
import { ModeMenu } from "./ModeMenu";
import { loadSavedModels, matchModel, modelLabel, modelMenuOptions, saveModels } from "./models";
import { isSessionMode, modeLabel } from "./modes";
import { fadeOutCopy, slideFrom } from "./motion";
import { PermissionPrompt } from "./PermissionPrompt";
import { ProjectHome } from "./ProjectHome";
import { ReadOnlyNote } from "./ReadOnlyNote";
import { UsageMeter } from "./UsageMeter";
import { nextUsage, type SessionUsage } from "./usage";
import type {
  ModelOption,
  PermissionMode,
  PermissionReply,
  PermissionRequest,
  SessionMessage,
  SessionMode,
} from "./protocol";
import { createFollowScroll } from "./scroll";
import "./SessionPane.css";

export function CurrentSession() {
  return (
    <Show when={current.home()} keyed fallback={<SessionView />}>
      {(path) => <ProjectHome path={path} />}
    </Show>
  );
}

function SessionView() {
  return (
    <Show when={current.session()} keyed>
      {(session) => <SessionPane sessionId={session.id} saved={session.saved} start={session.start} />}
    </Show>
  );
}

function SessionPane(props: { sessionId: string; saved: boolean; start?: SessionStart }) {
  const { sessionId, saved } = props;
  let dock: HTMLDivElement | undefined;
  let intro: HTMLHeadingElement | undefined;
  let input: HTMLTextAreaElement | undefined;
  let composer: HTMLFormElement | undefined;

  const scroll = createFollowScroll();
  const folders = createFolderState();
  const [draft, setDraft] = createSignal("");
  const [home, setHome] = createSignal("");
  const [hasHistory, setHasHistory] = createSignal(false);
  const [workingIn, setWorkingIn] = createSignal("");
  const [turns, setTurns] = createStore<Turn[]>([]);
  const [stopping, setStopping] = createSignal(false);
  const [notice, setNotice] = createSignal<Notice | null>(null);
  const [permissions, setPermissions] = createSignal<PermissionRequest[]>([]);
  const [answering, setAnswering] = createSignal(false);
  const [mode, setMode] = createSignal<PermissionMode>("default");
  const [modeKnown, setModeKnown] = createSignal(false);
  const [models, setModels] = createSignal<ModelOption[]>(loadSavedModels());
  const [model, setModel] = createSignal<string | null>(null);
  const [effort, setEffort] = createSignal<EffortChoice>(DEFAULT_EFFORT);
  const [usage, setUsage] = createSignal<SessionUsage | null>(null);
  const [opened, setOpened] = createSignal<OpenedSession | null>(null);
  const [loading, setLoading] = createSignal(saved);
  const [readOnly, setReadOnly] = createSignal(false);
  const [startedIn, setStartedIn] = createSignal<string | null>(null);
  const levels = () => effortLevels(models(), model() ?? "default");
  const running = () => turns.at(-1)?.status === "running";
  const locked = () => saved || hasHistory() || running();
  const folder = () => (saved ? (opened()?.folder ?? "") : (startedIn() ?? folders.folder()));
  const sessionPath = () => workingIn() || folder();

  createEffect(() => current.setBusy(running()));
  onCleanup(() => current.setBusy(false));

  const updateLast = (change: (turn: Turn) => void) =>
    setTurns(
      produce((all) => {
        const last = all.at(-1);
        if (last) change(last);
      }),
    );

  const finish = (status: TurnStatus, detail?: string) => {
    setStopping(false);
    setPermissions([]);
    setAnswering(false);
    updateLast((turn) => finishTurn(turn, status, detail));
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

  const listModels = () => void executeCommand("session.listModels").catch(() => {});

  async function openSaved() {
    try {
      const session = await executeCommand<OpenedSession>("session.open", { sessionId });
      setOpened(session);
      currentProject.set(projectFolder(session.folder) ?? "");
      setReadOnly(session.imported);
      setWorkingIn(session.cwd);
      setModel(session.model);
      setEffort(session.effort ?? DEFAULT_EFFORT);
      await executeCommand("session.loadHistory", { sessionId, cwd: session.cwd } satisfies LoadHistory);
    } catch (error) {
      setLoading(false);
      sessionFailed(String(error));
    }
  }

  function showHistory(history: SessionMessage[]) {
    const restored = turnsFromHistory(history, workingIn(), opened()?.outcome ?? null);
    setTurns(restored);
    setHasHistory(restored.length > 0);
    setLoading(false);
    scroll.jumpToEnd();
    if (!restored.length) {
      setNotice({
        source: "session",
        tone: "info",
        message: "Couldn't find this session's messages, so your next prompt starts it over.",
      });
    }
  }

  onMount(async () => {
    homeDir().then(setHome, () => {});
    listModels();
    if (saved) void openSaved();
    if (props.start) begin(props.start);
    try {
      if ((await executeCommand("sidecar.status")) === "stopped") setNotice(disconnected());
    } catch {
      setNotice(disconnected());
    }
  });

  const sub = events.on("sidecar.event", ({ payload: event }) => {
    if (event.type === "sidecar.ready") {
      if (notice()?.source === "sidecar") setNotice(null);
      listModels();
    } else if (event.type === "models.listed") {
      setModels(event.payload.models);
      saveModels(event.payload.models);
    } else if (event.type === "sidecar.exited") {
      finish("failed", "The connection to Claude Code was lost");
      setNotice(event.payload.restarting ? reconnecting() : disconnected(event.payload.error));
    } else if (event.type === "error") {
      const { command, message } = event.payload;
      if (typeof command !== "object" || !("sessionId" in command) || command.sessionId !== sessionId) return;
      if (command.type === "session.setMode") {
        return sessionFailed(`Couldn't switch to ${modeLabel(command.mode)}: ${message}`);
      }
      if (command.type === "session.setEffort") {
        return sessionFailed(`Couldn't switch to ${effortLabel(command.effort ?? DEFAULT_EFFORT)}: ${message}`);
      }
      if (command.type === "session.setModel") {
        return sessionFailed(`Couldn't switch to ${modelLabel(models(), command.model)}: ${message}`);
      }
      if (command.type === "session.history") {
        setLoading(false);
        return sessionFailed(`Couldn't load this session's messages: ${message}`);
      }
      if (command.type !== "session.start") return;
      const text = message || "Claude Code could not start this reply.";
      finish("failed", text);
      sessionFailed(text);
    } else if (event.type === "session.history" && event.payload.sessionId === sessionId) {
      showHistory(event.payload.messages);
    } else if (event.type === "session.message" && event.payload.sessionId === sessionId) {
      const { message } = event.payload;
      setHasHistory(true);
      if ("parent_tool_use_id" in message && message.parent_tool_use_id) return;
      if (message.type === "system" && message.subtype === "init") {
        setWorkingIn(message.cwd);
        followMode(message.permissionMode);
        setModel((current) => matchModel(models(), current, message.model));
      } else if (message.type === "system" && message.subtype === "status" && message.permissionMode) {
        followMode(message.permissionMode);
      } else {
        if (message.type === "result") setUsage((current) => nextUsage(current, message));
        updateLast((turn) => applyMessage(turn, message, workingIn()));
      }
    } else if (event.type === "permission.requested" && event.payload.sessionId === sessionId) {
      setPermissions((queue) => [...queue, event.payload]);
    } else if (event.type === "permission.settled" && event.payload.sessionId === sessionId) {
      const { requestId } = event.payload;
      if (permissions()[0]?.requestId === requestId) setAnswering(false);
      setPermissions((queue) => queue.filter((request) => request.requestId !== requestId));
    } else if (event.type === "session.ended" && event.payload.sessionId === sessionId) {
      const { reason, error } = event.payload;
      if (reason === "stopped") finish("stopped", "Stopped");
      else finish(reason === "failed" ? "failed" : "done", error);
      if (reason === "failed") sessionFailed(error ?? "Claude Code stopped with an error.");
    }
  });
  onCleanup(() => sub.dispose());

  function followMode(reported: PermissionMode) {
    setMode(reported);
    setModeKnown(true);
  }

  const selectMode = async (next: SessionMode) => {
    followMode(next);
    input?.focus();
    if (!running()) return;
    try {
      await executeCommand("session.setMode", { sessionId, mode: next } satisfies SetMode);
    } catch (error) {
      sessionFailed(`Couldn't switch to ${modeLabel(next)}: ${String(error)}`);
    }
  };

  const selectModel = async (next: string) => {
    setModel(next);
    input?.focus();
    if (!running()) return;
    try {
      await executeCommand("session.setModel", { sessionId, model: next } satisfies SetModel);
    } catch (error) {
      sessionFailed(`Couldn't switch to ${modelLabel(models(), next)}: ${String(error)}`);
    }
  };

  const selectEffort = async (next: EffortChoice) => {
    setEffort(next);
    input?.focus();
    if (!running()) return;
    try {
      await executeCommand("session.setEffort", {
        sessionId,
        effort: effortLevel(next),
      } satisfies SetEffort);
    } catch (error) {
      sessionFailed(`Couldn't switch to ${effortLabel(next)}: ${String(error)}`);
    }
  };

  const selectFolder = (path: string) => {
    if (locked()) return;
    folders.select(path);
    input?.focus();
  };

  const chooseFolder = async () => {
    const picked = await executeCommand<string | null>("session.chooseFolder", {
      defaultPath: folders.folder() || undefined,
    });
    if (picked) selectFolder(picked);
    else input?.focus();
  };

  const checkFolders = (paths: string[]) => executeCommand<boolean[]>("session.foldersExist", { paths });

  const dropFolder = createFolderDrop({
    target: () => composer,
    enabled: () => !locked(),
    isFolder: async (path) => (await checkFolders([path]))[0] ?? false,
    onDrop: selectFolder,
  });

  const send = async () => {
    const prompt = draft().trim();
    if (!prompt || running() || loading()) return;

    const dockTop = dock?.getBoundingClientRect().top;
    fadeOutCopy(intro);
    setTurns(turns.length, newTurn(prompt));
    setDraft("");
    if (notice()?.source === "session") setNotice(null);
    slideFrom(dock, dockTop);
    scroll.jumpToEnd();

    const current = mode();
    if (startedIn() === null) setStartedIn(folders.folder());
    try {
      await executeCommand("session.start", {
        sessionId,
        cwd: folder() || null,
        prompt,
        resume: hasHistory(),
        permissionMode: modeKnown() && isSessionMode(current) ? current : undefined,
        model: model() ?? undefined,
        effort: effortLevel(effort()) ?? undefined,
      } satisfies StartSession);
    } catch (error) {
      finish("failed", String(error));
      sessionFailed(String(error));
    }
  };

  function begin(start: SessionStart) {
    if (start.mode) followMode(start.mode);
    if (start.model) setModel(start.model);
    if (start.effort) setEffort(start.effort);
    setDraft(start.prompt);
    void send();
  }

  const answerPermission = async (request: PermissionRequest, reply: PermissionReply) => {
    if (answering()) return;
    setAnswering(true);
    try {
      await executeCommand("session.respondPermission", {
        sessionId,
        requestId: request.requestId,
        ...reply,
      } satisfies RespondPermission);
    } catch (error) {
      setAnswering(false);
      sessionFailed(`Couldn't send your answer to Claude Code: ${String(error)}`);
    }
  };

  const continueHere = () => {
    setReadOnly(false);
    queueMicrotask(() => input?.focus());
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
      <div class="scroller" ref={scroll.ref} {...scroll.handlers}>
        <div class="column">
          <Show
            when={turns.length}
            fallback={
              <h1 class="intro" classList={{ loading: loading() }} ref={intro}>
                {loading() ? "Loading this session…" : "What should Claude work on?"}
              </h1>
            }
          >
            <MessageList turns={turns} scroller={scroll.scroller} onLayout={scroll.followEnd} />
          </Show>
        </div>
      </div>
      <div class="dock" ref={dock}>
        <Show when={turns.length && !scroll.pinned()}>
          <button type="button" class="jump" onClick={scroll.jumpToEnd}>
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M4 6l4 4 4-4" />
            </svg>
            Jump to latest
          </button>
        </Show>
        <div class="column">
          <Show when={notice()}>{(current) => <Banner notice={current()} onDismiss={() => setNotice(null)} />}</Show>
          <Show when={permissions()[0]} keyed>
            {(request) => (
              <PermissionPrompt
                request={request}
                cwd={sessionPath()}
                queued={permissions().length}
                answering={answering()}
                onAnswer={(reply) => answerPermission(request, reply)}
              />
            )}
          </Show>
          <Show when={!readOnly()} fallback={<ReadOnlyNote onContinue={continueHere} />}>
            <Composer
              value={draft()}
              busy={running()}
              stopping={stopping()}
              onInput={setDraft}
              onSend={send}
              onStop={stop}
              textareaRef={(el) => (input = el)}
              formRef={(el) => (composer = el)}
              dropHint={dropFolder() && `Work in ${baseName(dropFolder())}`}
              tools={
                <div class="composer-tools">
                  <FolderMenu
                    folder={folder()}
                    pinned={folders.pinned()}
                    recent={folders.recent()}
                    home={home()}
                    locked={locked()}
                    sessionPath={sessionPath()}
                    checkFolders={checkFolders}
                    onSelect={selectFolder}
                    onClear={() => {
                      folders.clear();
                      input?.focus();
                    }}
                    onBrowse={chooseFolder}
                    onForget={folders.forget}
                    onTogglePin={folders.togglePin}
                    onClearRecent={folders.clearRecent}
                    onReveal={() => void executeCommand("session.revealFolder", { path: sessionPath() })}
                    onCopy={() => navigator.clipboard.writeText(sessionPath())}
                  />
                  <ModeMenu mode={mode()} onSelect={selectMode} />
                  <Show when={models().length > 0}>
                    <SelectMenu
                      label="Model"
                      value={model() ?? "default"}
                      text={modelLabel(models(), model() ?? "default")}
                      options={modelMenuOptions(models())}
                      changed={(model() ?? "default") !== "default"}
                      moreLabel="More models"
                      onSelect={selectModel}
                    />
                  </Show>
                  <Show when={models().length > 0 && levels().length > 0}>
                    <SelectMenu
                      label="Effort"
                      value={effort()}
                      text={effortLabel(effort())}
                      options={effortMenuOptions(levels())}
                      changed={effort() !== DEFAULT_EFFORT}
                      onSelect={selectEffort}
                    />
                  </Show>
                  <Show when={usage()}>{(current) => <UsageMeter usage={current()} models={models()} />}</Show>
                </div>
              }
            />
          </Show>
        </div>
      </div>
    </section>
  );
}
