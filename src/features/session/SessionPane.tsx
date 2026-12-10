import { homeDir } from "@tauri-apps/api/path";
import { createEffect, createSignal, on, onCleanup, onMount, Show } from "solid-js";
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
import { turnsFromHistory } from "./messages";
import { ModeMenu } from "./ModeMenu";
import { loadSavedModels, matchModel, modelLabel, modelMenuOptions, saveModels } from "./models";
import { isSessionMode, modeLabel } from "./modes";
import { fadeOutCopy, slideFrom } from "./motion";
import { PermissionPrompt } from "./PermissionPrompt";
import { ProjectHome } from "./ProjectHome";
import { ReadOnlyNote } from "./ReadOnlyNote";
import { UsageMeter } from "./UsageMeter";
import { runs } from "./runs";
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
  const [savedCwd, setSavedCwd] = createSignal("");
  const [sidecarNotice, setSidecarNotice] = createSignal<Notice | null>(null);
  const [mode, setMode] = createSignal<PermissionMode>("default");
  const [modeKnown, setModeKnown] = createSignal(false);
  const [models, setModels] = createSignal<ModelOption[]>(loadSavedModels());
  const [model, setModel] = createSignal<string | null>(null);
  const [effort, setEffort] = createSignal<EffortChoice>(DEFAULT_EFFORT);
  const [opened, setOpened] = createSignal<OpenedSession | null>(null);
  const live = !!runs.get(sessionId)?.turns.length;
  const [loading, setLoading] = createSignal(saved && !live);
  const [readOnly, setReadOnly] = createSignal(false);
  const run = () => runs.get(sessionId);
  const turns = () => run()?.turns ?? [];
  const hasHistory = () => run()?.hasHistory ?? false;
  const workingIn = () => run()?.workingIn || savedCwd();
  const stopping = () => run()?.stopping ?? false;
  const permissions = (): PermissionRequest[] => run()?.permissions ?? [];
  const answering = () => run()?.answering ?? false;
  const usage = () => run()?.usage ?? null;
  const notice = () => sidecarNotice() ?? run()?.notice ?? null;
  const levels = () => effortLevels(models(), model() ?? "default");
  const running = () => runs.running(sessionId);
  const locked = () => saved || hasHistory() || running();
  const folder = () => run()?.folder ?? (saved ? (opened()?.folder ?? "") : folders.folder());
  const sessionPath = () => workingIn() || folder();

  createEffect(
    on(
      () => run()?.mode,
      (reported) => reported && followMode(reported),
    ),
  );
  createEffect(
    on(
      () => run()?.model,
      (reported) => reported && setModel((chosen) => matchModel(models(), chosen, reported)),
    ),
  );

  const setNotice = (next: Notice | null) => {
    if (next?.source === "sidecar") return setSidecarNotice(next);
    if (!next && sidecarNotice()) return setSidecarNotice(null);
    runs.setNotice(sessionId, next);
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

  const sessionFailed = (message: string) => runs.setNotice(sessionId, { source: "session", tone: "error", message });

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
      setSavedCwd(session.cwd);
      setModel(session.model);
      setEffort(session.effort ?? DEFAULT_EFFORT);
      if (live) return;
      await executeCommand("session.loadHistory", { sessionId, cwd: session.cwd } satisfies LoadHistory);
    } catch (error) {
      setLoading(false);
      sessionFailed(String(error));
    }
  }

  function showHistory(history: SessionMessage[]) {
    const restored = turnsFromHistory(history, workingIn(), opened()?.outcome ?? null);
    runs.restore(sessionId, restored);
    setLoading(false);
    scroll.jumpToEnd();
    if (!restored.length) {
      runs.setNotice(sessionId, {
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
    if (live) scroll.jumpToEnd();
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
    } else if (event.type === "session.history" && event.payload.sessionId === sessionId) {
      showHistory(event.payload.messages);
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
    const resume = hasHistory();
    runs.begin(sessionId, prompt, folder());
    setDraft("");
    slideFrom(dock, dockTop);
    scroll.jumpToEnd();

    const current = mode();
    try {
      await executeCommand("session.start", {
        sessionId,
        cwd: folder() || null,
        prompt,
        resume,
        permissionMode: modeKnown() && isSessionMode(current) ? current : undefined,
        model: model() ?? undefined,
        effort: effortLevel(effort()) ?? undefined,
      } satisfies StartSession);
    } catch (error) {
      runs.fail(sessionId, String(error));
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
    runs.setAnswering(sessionId, true);
    try {
      await executeCommand("session.respondPermission", {
        sessionId,
        requestId: request.requestId,
        ...reply,
      } satisfies RespondPermission);
    } catch (error) {
      runs.setAnswering(sessionId, false);
      sessionFailed(`Couldn't send your answer to Claude Code: ${String(error)}`);
    }
  };

  const continueHere = () => {
    setReadOnly(false);
    queueMicrotask(() => input?.focus());
  };

  const stop = async () => {
    if (!running() || stopping()) return;
    runs.setStopping(sessionId, true);
    try {
      await executeCommand("session.stop", { sessionId } satisfies StopSession);
    } catch {
      runs.setStopping(sessionId, false);
    }
  };

  return (
    <section class="session" classList={{ empty: !turns().length }}>
      <div class="scroller" ref={scroll.ref} {...scroll.handlers}>
        <div class="column">
          <Show
            when={turns().length}
            fallback={
              <h1 class="intro" classList={{ loading: loading() }} ref={intro}>
                {loading() ? "Loading this session…" : "What should Claude work on?"}
              </h1>
            }
          >
            <MessageList turns={turns()} scroller={scroll.scroller} onLayout={scroll.followEnd} />
          </Show>
        </div>
      </div>
      <div class="dock" ref={dock}>
        <Show when={turns().length && !scroll.pinned()}>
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
