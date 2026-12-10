import { homeDir } from "@tauri-apps/api/path";
import { createResource, createSignal, For, onCleanup, Show } from "solid-js";
import { events, executeCommand } from "../../core";
import { SelectMenu } from "../../ui/SelectMenu";
import { Composer } from "./Composer";
import { current } from "./current";
import { DEFAULT_EFFORT, effortLabel, effortLevels, effortMenuOptions, type EffortChoice } from "./effort";
import type { GitStatus } from "./feature";
import { currentProject } from "./folderState";
import { shortPath } from "./folders";
import { sessionTitle, timeAgo, type SessionSummary } from "./history";
import { ModeMenu } from "./ModeMenu";
import { loadSavedModels, modelLabel, modelMenuOptions } from "./models";
import { baseName } from "./paths";
import { branchLabel, changesLabel, projectInitials, projectKey, projectTone } from "./projects";
import type { SessionMode } from "./protocol";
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
  const [models, setModels] = createSignal(loadSavedModels());
  const [model, setModel] = createSignal<string | null>(null);
  const [effort, setEffort] = createSignal<EffortChoice>(DEFAULT_EFFORT);
  const [now, setNow] = createSignal(Date.now());
  let input: HTMLTextAreaElement | undefined;

  const levels = () => effortLevels(models(), model() ?? "default");
  const clock = setInterval(() => setNow(Date.now()), 30_000);
  const sub = events.on("sidecar.event", ({ payload: event }) => {
    if (event.type === "sessions.changed") void refetch();
    if (event.type === "models.listed") setModels(event.payload.models);
  });
  void executeCommand("session.listModels").catch(() => {});
  onCleanup(() => {
    clearInterval(clock);
    sub.dispose();
  });

  const mine = () =>
    (sessions.latest ?? [])
      .filter((session) => projectKey(session.folder) === key)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  const summary = () => {
    const count = mine().length;
    const last = mine()[0];
    const sessionsText = `${count} ${count === 1 ? "session" : "sessions"}`;
    if (!last) return sessionsText;
    const when = timeAgo(last.updatedAt, now());
    return `${sessionsText} · last change ${when === "Just now" ? "just now" : when}`;
  };

  const pick =
    <T,>(set: (value: T) => void) =>
    (value: T) => {
      set(value);
      input?.focus();
    };
  const selectMode = pick((next: SessionMode) => setMode(next));
  const selectModel = pick((next: string) => setModel(next));
  const selectEffort = pick((next: EffortChoice) => setEffort(next));

  const start = () => {
    const text = prompt().trim();
    if (!text) return;
    currentProject.set(props.path);
    current.startNew({
      prompt: text,
      mode: mode() === "default" ? undefined : mode(),
      model: model() ?? undefined,
      effort: effort() === DEFAULT_EFFORT ? undefined : effort(),
    });
  };

  return (
    <div class="project-home">
      <div class="home-column">
        <header class="home-head">
          <span class="home-tile" data-tone={projectTone(key)} aria-hidden="true">
            {projectInitials(name)}
          </span>
          <div class="home-title">
            <h1>{name}</h1>
            <p title={props.path}>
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
        </header>

        <div class="home-chips" aria-live="polite">
          <Show
            when={git.state === "ready"}
            fallback={<span class="home-chip muted">{git.error ? "Couldn't read git" : "Reading git…"}</span>}
          >
            <Show when={git()} fallback={<span class="home-chip muted">Not a git repository</span>}>
              {(status) => (
                <>
                  <span class="home-chip mono" title="Branch">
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

        <Composer
          value={prompt()}
          busy={false}
          stopping={false}
          placeholder={`What should Claude work on in ${name}?`}
          onInput={setPrompt}
          onSend={start}
          onStop={() => {}}
          textareaRef={(el) => (input = el)}
          tools={
            <div class="composer-tools">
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
            </div>
          }
        />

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
  );
}
