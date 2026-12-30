import { homeDir } from "@tauri-apps/api/path";
import { createResource, createSignal, For, onCleanup, Show } from "solid-js";
import { events, executeCommand } from "../../core";
import { OtherAccount } from "../accounts/OtherAccount";
import { claudeAccounts } from "../accounts/store";
import { LimitBanner, plan } from "../usage";
import { Composer } from "./Composer";
import { current } from "./current";
import { DEFAULT_EFFORT, effortLevels, type EffortChoice } from "./effort";
import type { GitStatus } from "./feature";
import { drafts, keepDraft } from "./drafts";
import { DropOverlay } from "./DropOverlay";
import { createDrop } from "./fileDrop";
import { createTray } from "./attachmentTray";
import { quotedPath } from "./attachments";
import { AttachmentViewer } from "./AttachmentViewer";
import { currentProject } from "./folderState";
import { shortPath } from "./folders";
import { sessionTitle, timeAgo, type SessionSummary } from "./history";
import { createModelList } from "./modelList";
import { baseName } from "./paths";
import { followOptions, followProject } from "./projectChoices";
import { startFolderOf } from "./projectSettings";
import { branchLabel, changesLabel, projectInitials, projectKey, projectTone } from "./projects";
import type { SessionMode } from "./protocol";
import { MakeStyle } from "./MakeStyle";
import { styleSettings } from "./outputStyles";
import { PermissionMenu, SessionOptions } from "./SessionOptions";
import { StartsIn } from "./StartsIn";
import { styleChoice } from "./styleChoice";
import "./ProjectHome.css";

const RECENT = 8;

export function ProjectHome(props: { path: string }) {
  const key = projectKey(props.path);
  const name = baseName(props.path);
  const [sessions, { refetch }] = createResource(() => executeCommand<SessionSummary[]>("session.list"));
  const [git] = createResource(() => executeCommand<GitStatus | null>("project.gitStatus", { path: props.path }));
  const [home] = createResource(() => homeDir().catch(() => ""));
  const [prompt, setPrompt] = createSignal("");
  const [mode, setMode] = createSignal<SessionMode>("default");
  const models = createModelList();
  const [model, setModel] = createSignal<string | null>(null);
  const [effort, setEffort] = createSignal<EffortChoice>(DEFAULT_EFFORT);
  const [style, setStyle] = createSignal<string | null>(null);
  const [makingStyle, setMakingStyle] = createSignal(false);
  const [styleProblem, setStyleProblem] = createSignal("");
  const pickStyle = (name: string) => {
    project.chose("outputStyle");
    setStyle(name);
  };
  const project = followProject(
    () => props.path,
    () => true,
    {
      model: setModel,
      effort: (level) => setEffort(level ?? DEFAULT_EFFORT),
      permissionMode: (next) => setMode(next ?? "default"),
      outputStyle: (next) => setStyle(next ?? styleSettings.value().style),
    },
  );
  const [now, setNow] = createSignal(Date.now());

  const levels = () => effortLevels(models(), model() ?? "default");
  const clock = setInterval(() => setNow(Date.now()), 30_000);
  const sub = events.on("sidecar.event", ({ payload: event }) => {
    if (event.type === "sessions.changed") void refetch();
  });
  onCleanup(() => {
    clearInterval(clock);
    sub.dispose();
  });

  const mine = () =>
    (sessions.latest ?? [])
      .filter((session) => projectKey(session.folder) === key && !session.archivedAt)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  const summary = () => {
    const count = mine().length;
    const last = mine()[0];
    const sessionsText = `${count} ${count === 1 ? "session" : "sessions"}`;
    if (!last) return sessionsText;
    const when = timeAgo(last.updatedAt, now());
    return `${sessionsText} · last change ${when === "Just now" ? "just now" : when}`;
  };

  const sessionId = drafts.unsavedIn(props.path)?.sessionId ?? crypto.randomUUID();
  let starting = false;
  const place = { cwd: props.path, project: props.path };
  const [sending, setSending] = createSignal(false);
  let input: HTMLTextAreaElement | undefined;
  const tray = createTray({
    sessionId,
    place: () => place,
    onFolder(path) {
      setPrompt((text) => (text && !/\s$/.test(text) ? `${text} ${quotedPath(path)}` : text + quotedPath(path)));
      input?.focus();
    },
  });
  keepDraft({
    sessionId,
    text: prompt,
    setText: setPrompt,
    tray,
    folder: () => props.path,
    unsaved: () => true,
    keeps: () => !starting,
    input: () => input,
  });
  const attachFiles = async () => {
    const picked = await executeCommand<string[] | null>("session.chooseFiles", { defaultPath: props.path });
    if (picked) tray.addPaths(picked);
    input?.focus();
  };
  const checkFolders = (paths: string[]) => executeCommand<boolean[]>("session.foldersExist", { paths });
  let page!: HTMLDivElement;
  const dropping = createDrop({
    folderTarget: () => undefined,
    takesFolder: () => false,
    onFolder: () => {},
    fileTarget: () => page,
    takesFiles: () => true,
    onFiles(paths) {
      tray.addPaths(paths);
      input?.focus();
    },
    areFolders: checkFolders,
  });

  const start = async () => {
    if (sending()) return;
    if (tray.items().length) {
      setSending(true);
      if (!(await tray.settle().finally(() => setSending(false)))) return;
    }
    const text = prompt().trim();
    const attachments = tray.release();
    if (!text && !attachments.length) return;
    starting = true;
    drafts.clear(sessionId);
    currentProject.set(props.path);
    current.startNew({
      id: sessionId,
      prompt: text,
      attachments,
      mode: project.follows("permissionMode") ? undefined : mode(),
      model: project.follows("model") ? undefined : (model() ?? undefined),
      effort: project.follows("effort") ? undefined : effort(),
      outputStyle: project.follows("outputStyle") ? undefined : (style() ?? undefined),
    });
  };

  return (
    <div class="home-frame" ref={page}>
      <div class="project-home">
        <div class="home-column">
          <header class="home-head">
            <span class="home-tile" data-tone={projectTone(key)} aria-hidden="true">
              {projectInitials(name)}
            </span>
            <div class="home-title">
              <h1>{name}</h1>
              <p data-tip-cut data-tip={props.path}>
                {home.state === "ready" ? shortPath(props.path, home() ?? "") : props.path} · {summary()}
              </p>
            </div>
            <button
              type="button"
              class="home-action"
              onClick={() => void executeCommand("session.revealFolder", { path: props.path })}
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M2 4.5V12a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1H8L6.5 3.5H3A1 1 0 0 0 2 4.5z" />
              </svg>
              Show in Explorer
            </button>
            <button
              type="button"
              class="home-action"
              onClick={() => void executeCommand("project.showRunning", { path: props.path })}
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M1.5 8.5h3l2-5 3 9 2-4h3" />
              </svg>
              Running now
            </button>
            <button
              type="button"
              class="home-action"
              aria-label="Project settings"
              onClick={() => void executeCommand("project.showSettings", { path: props.path })}
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M2 5h6M11 5h3M2 11h3M8 11h6M9.5 3.5v3M6.5 9.5v3" />
              </svg>
              Settings
            </button>
            <Show when={git()}>
              <button
                type="button"
                class="home-action"
                onClick={() => void executeCommand("project.showWorktrees", { path: props.path })}
              >
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <circle cx="4.5" cy="3.5" r="1.6" />
                  <circle cx="4.5" cy="12.5" r="1.6" />
                  <circle cx="11.5" cy="4.5" r="1.6" />
                  <path d="M4.5 5.1v5.8M11.5 6.1c0 3.4-7 2.4-7 4.8" />
                </svg>
                Worktrees
              </button>
            </Show>
          </header>

          <div class="home-chips" aria-live="polite">
            <Show
              when={git.state === "ready"}
              fallback={<span class="home-chip muted">{git.error ? "Couldn't read git" : "Reading git…"}</span>}
            >
              <Show when={git()} fallback={<span class="home-chip muted">Not a git repository</span>}>
                {(status) => (
                  <>
                    <span class="home-chip mono" data-tip="Branch">
                      <svg viewBox="0 0 16 16" aria-hidden="true">
                        <path d="M5 3v7M5 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM11 6a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM11 6v1a3 3 0 0 1-3 3H5" />
                      </svg>
                      {branchLabel(status())}
                    </span>
                    <span class="home-chip" classList={{ dirty: status().changes > 0 }}>
                      {changesLabel(status())}
                    </span>
                  </>
                )}
              </Show>
            </Show>
          </div>

          <Show when={plan.blocking()}>
            {(limit) => (
              <LimitBanner limit={limit()} now={plan.now()}>
                <OtherAccount
                  except={claudeAccounts.inUse()}
                  onUse={(id) =>
                    void claudeAccounts.use(id).catch((error) => console.error("[accounts] could not switch", error))
                  }
                />
              </LimitBanner>
            )}
          </Show>
          <Composer
            value={prompt()}
            folder={props.path}
            commandsFolder={startFolderOf(props.path) ?? undefined}
            tray={tray}
            sending={sending()}
            onAttach={() => void attachFiles()}
            textareaRef={(el) => (input = el)}
            busy={false}
            stopping={false}
            held={Boolean(plan.blocking())}
            placeholder={`What should Claude work on in ${name}?`}
            onInput={setPrompt}
            onSend={() => void start()}
            onStop={() => {}}
            lead={
              <>
                <PermissionMenu
                  mode={mode()}
                  follow={{
                    on: project.follows("permissionMode"),
                    mode: project.defaults().permissionMode ?? "default",
                    onPick: () => project.follow("permissionMode"),
                  }}
                  onMode={(next) => {
                    project.chose("permissionMode");
                    setMode(next);
                  }}
                />
                <StartsIn start={startFolderOf(props.path)} work={props.path} />
              </>
            }
            tools={
              <div class="composer-tools">
                <SessionOptions
                  models={models()}
                  model={model() ?? "default"}
                  effort={effort()}
                  levels={models().length ? levels() : []}
                  follow={followOptions(project, name)}
                  style={styleChoice({
                    chosen: style(),
                    folder: startFolderOf(props.path) ?? props.path,
                    project,
                    canFollow: true,
                    onPick: pickStyle,
                    onMake: () => setMakingStyle(true),
                    onProblem: setStyleProblem,
                  })}
                  onModel={(next) => {
                    project.chose("model");
                    setModel(next);
                  }}
                  onEffort={(next) => {
                    project.chose("effort");
                    setEffort(next);
                  }}
                />
              </div>
            }
          />

          <Show when={styleProblem()}>
            <p class="home-problem" role="alert">
              {styleProblem()}
            </p>
          </Show>
          <Show when={makingStyle()}>
            <MakeStyle folder="" onMade={pickStyle} onClose={() => setMakingStyle(false)} />
          </Show>

          <section class="home-recent" aria-labelledby="home-recent-title">
            <h2 id="home-recent-title">Recent sessions</h2>
            <Show when={mine().length} fallback={<p class="home-empty">No sessions in this project yet.</p>}>
              <ul>
                <For each={mine().slice(0, RECENT)}>
                  {(session) => (
                    <li>
                      <button type="button" onClick={() => current.open(session.id)}>
                        <span
                          class="home-glyph"
                          classList={{ failed: session.outcome === "failed" }}
                          aria-hidden="true"
                        />
                        <span class="home-recent-title">{sessionTitle(session)}</span>
                        <Show when={session.outcome === "failed"}>
                          <span class="home-failed">Failed</span>
                        </Show>
                        <span class="home-recent-when">{timeAgo(session.updatedAt, now())}</span>
                      </button>
                    </li>
                  )}
                </For>
              </ul>
            </Show>
          </section>
        </div>
      </div>
      <DropOverlay dragged={dropping()} />
      <AttachmentViewer />
    </div>
  );
}
