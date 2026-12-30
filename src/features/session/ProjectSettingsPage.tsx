import { invoke } from "@tauri-apps/api/core";
import { createResource, createSignal, For, onMount, Show, type JSX } from "solid-js";
import { executeCommand } from "../../core";
import { SelectMenu, type SelectOption } from "../../ui/SelectMenu";
import { current } from "./current";
import { defaultEffort, effortLevels, effortMenuOptions } from "./effort";
import { createModelList } from "./modelList";
import { modelLabel, modelMenuOptions } from "./models";
import { MODE_OPTIONS, modeLabel } from "./modes";
import { outputStyles, resolveStyle, styleLabel, stylesOf, styleSettings } from "./outputStyles";
import { baseName, samePath } from "./paths";
import { projectSettings, startFolderOf, type ProjectDefaults } from "./projectSettings";
import { projectFor, projectInitials } from "./projects";
import type { EffortLevel, SessionMode } from "./protocol";
import { repoAccounts } from "./repoAccounts";
import type { ShownVariable } from "./variables";
import { siteName } from "../../../sidecar/src/sites.ts";
import { goneNote } from "./StyleRow";
import { VariablesPanel } from "./VariablesPanel";
import "../../ui/SettingRow.css";
import "./ProjectHome.css";
import "./ProjectSettingsPage.css";

const PLACES = [
  { value: "worktree" as const, label: "New worktree", detail: "A copy of its own on a new branch" },
  { value: "checkout" as const, label: "This checkout", detail: "Your own folder. Cards always get a worktree." },
];

const PROJECT_FOLDER = "The project's folder";

const capital = (text: string) => text[0]!.toUpperCase() + text.slice(1);
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function ProjectSettingsPage(props: { path: string }) {
  const project = projectFor(props.path);
  const models = createModelList();
  const own = () => projectSettings.of(props.path);
  const [problem, setProblem] = createSignal("");
  const [editing, setEditing] = createSignal(false);
  const [variables, { refetch }] = createResource(() =>
    invoke<ShownVariable[]>("project_variables", { folder: props.path }).catch((error) => {
      setProblem(errorText(error));
      return [];
    }),
  );
  const [checks] = createResource(() =>
    invoke<{ name: string }[]>("read_checks", { worktree: props.path }).then(
      (found) => found.map((check) => check.name).join(", ") || "None yet",
      () => "The file has a mistake in it",
    ),
  );
  const [repo] = createResource(() => invoke<string | null>("github_repo", { path: props.path }).catch(() => null));
  const [email] = createResource(() => invoke<string>("commit_email", { path: props.path }).catch(() => ""));
  const [websites, { refetch: readWebsites }] = createResource(() =>
    invoke<string[]>("preview_sites", { folder: props.path }).catch((error) => {
      setProblem(errorText(error));
      return [];
    }),
  );
  const removeWebsite = (origin: string) =>
    void attempt(invoke("forget_preview_site", { folder: props.path, origin }).then(() => readWebsites()));
  const account = () => repoAccounts.of(repo.latest);
  const attempt = async (work: Promise<unknown>) => {
    setProblem("");
    await work.catch((error) => setProblem(errorText(error)));
  };
  const change = (changes: Partial<ProjectDefaults>) => void attempt(projectSettings.change(props.path, changes));

  const model = () => own().model ?? "default";
  const levels = () => effortLevels(models(), model());
  const efforts = () => effortMenuOptions(levels(), defaultEffort(models(), model()));
  const usualEffort = () => efforts().find((option) => option.isDefault);
  const modelOptions = () =>
    modelMenuOptions(models()).map((option) => ({ ...option, value: option.alias ?? option.value }));
  // Tenhand's own default goes by the name of the model it stands for, so picking that keeps to it.
  const usualModel = () => modelOptions().find((option) => option.isDefault)?.value ?? "default";
  const stylesFolder = () => startFolderOf(props.path) ?? props.path;
  const styles = () => outputStyles.of(stylesFolder());
  const style = () => resolveStyle(own().outputStyle ?? styleSettings.value().style, styles());
  const goneStyle = () => (own().outputStyle ? style().gone : null);
  onMount(() => void projectSettings.load(props.path).then(() => outputStyles.read(stylesFolder())));
  const variablesText = () => {
    const count = variables.latest?.length;
    if (count === undefined) return "Given to sessions, checks and the setup script";
    return `${count || "None"} set, for sessions, checks and the setup script`;
  };

  const pickStart = async () => {
    const picked = await executeCommand<string | null>("session.chooseFolder", {
      title: "Choose the folder Claude starts in",
      defaultPath: startFolderOf(props.path) ?? props.path,
    });
    if (picked) change({ startFolder: samePath(picked, props.path) ? null : picked });
  };
  const startOptions = (): SelectOption<string>[] => {
    const start = startFolderOf(props.path);
    return [
      { value: "", label: PROJECT_FOLDER, detail: props.path },
      ...(start ? [{ value: start, label: baseName(start), detail: start }] : []),
    ];
  };

  function Row<T extends string>(row: {
    label: string;
    own: T | null;
    usual: T;
    text: string;
    note?: string | null;
    options: SelectOption<T>[];
    action?: { label: string; run(): void };
    onChange(value: T | null): void;
  }) {
    return (
      <div class="setting-row">
        <span class="setting-text">
          <span class="setting-label">{row.label}</span>
          <span class="setting-description">
            {row.note ?? (row.own === null ? "Tenhand's default" : "Changed for this project")}
          </span>
        </span>
        <Show when={row.own !== null}>
          <button
            type="button"
            class="ps-button quiet"
            aria-label={`Reset ${row.label}`}
            onClick={() => row.onChange(null)}
          >
            Reset
          </button>
        </Show>
        <SelectMenu
          label={row.label}
          value={row.own ?? row.usual}
          text={row.text}
          changed={row.own !== null}
          options={row.options}
          action={row.action}
          below
          onSelect={(value) => row.onChange(value as T)}
        />
      </div>
    );
  }

  const EditRow = (row: { label: string; about: string; children: JSX.Element }) => (
    <div class="setting-row">
      <span class="setting-text">
        <span class="setting-label">{row.label}</span>
        <span class="setting-description">{row.about}</span>
      </span>
      {row.children}
    </div>
  );

  return (
    <div class="project-home project-settings">
      <div class="home-column ps-column">
        <header class="ps-head">
          <button
            type="button"
            class="home-tile"
            data-tone={project.tone}
            aria-label={`Open ${project.name}`}
            data-tip="Project home"
            onClick={() => current.showHome(props.path)}
          >
            {projectInitials(project.name)}
          </button>
          <div>
            <h1>{capital(project.name)} settings</h1>
            <p>Only for this project. Everything else follows Settings.</p>
          </div>
        </header>
        <Show when={problem()}>
          <p class="ps-problem" role="alert">
            {problem()}
          </p>
        </Show>

        <section aria-labelledby="ps-starts">
          <h2 id="ps-starts" class="ps-cap">
            New sessions and cards
          </h2>
          <Row
            label="Model"
            own={own().model}
            usual={usualModel()}
            text={modelLabel(models(), model())}
            options={modelOptions()}
            onChange={(value) => change({ model: value })}
          />
          <Show when={levels().length}>
            <Row<EffortLevel>
              label="Effort"
              own={own().effort}
              usual={usualEffort()?.level ?? "high"}
              text={efforts().find((option) => option.level === (own().effort ?? usualEffort()?.level))?.label ?? ""}
              options={efforts().map(({ level, label, detail }) => ({ value: level, label, detail }))}
              onChange={(value) => change({ effort: value })}
            />
          </Show>
          <Row
            label="Style"
            own={own().outputStyle ? style().name : null}
            usual={style().name}
            text={styleLabel(style().name)}
            note={goneStyle() ? goneNote(goneStyle()!) : null}
            options={stylesOf(styles()).map(({ name, description }) => ({
              value: name,
              label: styleLabel(name),
              detail: description ?? undefined,
            }))}
            onChange={(value) => change({ outputStyle: value })}
          />
          <Row<SessionMode>
            label="Permissions"
            own={own().permissionMode}
            usual="default"
            text={modeLabel(own().permissionMode ?? "default")}
            options={MODE_OPTIONS.map(({ mode, label, detail }) => ({ value: mode, label, detail }))}
            onChange={(value) => change({ permissionMode: value })}
          />
          <Row
            label="Where they run"
            own={own().place}
            usual="worktree"
            text={PLACES.find((place) => place.value === (own().place ?? "worktree"))!.label}
            options={PLACES}
            onChange={(value) => change({ place: value })}
          />
          <Row
            label="Start Claude in"
            own={startFolderOf(props.path)}
            usual=""
            text={baseName(startFolderOf(props.path) ?? "") || PROJECT_FOLDER}
            note="Claude reads its instructions, skills, hooks and connectors there. Changes and commits stay in this project."
            options={startOptions()}
            action={{ label: "Choose a folder…", run: () => void pickStart() }}
            onChange={(value) => change({ startFolder: value || null })}
          />
        </section>

        <Show when={account()?.login}>
          {(login) => (
            <section aria-labelledby="ps-github">
              <h2 id="ps-github" class="ps-cap">
                GitHub
              </h2>
              <EditRow label="GitHub account" about={`For ${repo.latest}: pull requests, issues and pushing`}>
                <SelectMenu
                  label="GitHub account"
                  value={login()}
                  text={login()}
                  options={account()!.accounts.map((one) => ({ value: one, label: one }))}
                  below
                  onSelect={(one) => void attempt(repoAccounts.use(repo.latest!, one))}
                />
              </EditRow>
              <EditRow label="Commits as" about="From git, for this project">
                <span class="ps-value">{email() || "Not set"}</span>
              </EditRow>
            </section>
          )}
        </Show>

        <Show when={websites.latest?.length}>
          <section aria-labelledby="ps-websites">
            <h2 id="ps-websites" class="ps-cap">
              Websites Claude may use
            </h2>
            <p class="ps-note">In the preview, for this project</p>
            <ul class="ps-panel ps-sites">
              <For each={websites.latest}>
                {(origin) => (
                  <li>
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <circle cx="8" cy="8" r="5.75" />
                      <path d="M2.5 8h11M8 2.25c1.7 1.7 2.4 3.6 2.4 5.75S9.7 12.05 8 13.75C6.3 12.05 5.6 10.15 5.6 8S6.3 3.95 8 2.25z" />
                    </svg>
                    <span>{siteName(origin)}</span>
                    <button
                      type="button"
                      class="ps-button quiet"
                      aria-label={`Remove ${siteName(origin)}`}
                      onClick={() => removeWebsite(origin)}
                    >
                      Remove
                    </button>
                  </li>
                )}
              </For>
            </ul>
          </section>
        </Show>

        <section aria-labelledby="ps-commands">
          <h2 id="ps-commands" class="ps-cap">
            Commands
          </h2>
          <EditRow label="Variables" about={variablesText()}>
            <button
              type="button"
              class="ps-button"
              aria-expanded={editing()}
              aria-controls="ps-variables"
              onClick={() => setEditing(!editing())}
            >
              {editing() ? "Close" : "Edit"}
            </button>
          </EditRow>
          <Show when={editing()}>
            <VariablesPanel folder={props.path} variables={variables.latest ?? []} onChanged={() => void refetch()} />
          </Show>
          <EditRow label="Setup script" about="Runs in every new worktree">
            <button
              type="button"
              class="ps-button"
              aria-label="Edit the setup script"
              onClick={() => void attempt(invoke("edit_setup_script", { repo: props.path }))}
            >
              Edit
            </button>
          </EditRow>
          <EditRow label="Checks" about={checks() ?? "What a task must pass before it reaches Review"}>
            <button
              type="button"
              class="ps-button"
              aria-label="Edit the checks"
              onClick={() => void attempt(invoke("edit_checks", { repo: props.path }))}
            >
              Edit
            </button>
          </EditRow>
        </section>
      </div>
    </div>
  );
}
