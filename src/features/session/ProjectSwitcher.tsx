import { createMemo, createSignal, createUniqueId, For, Match, onCleanup, Show, Switch, type JSX } from "solid-js";
import { Skeleton } from "../../ui/Loading";
import { Spinner } from "../../ui/Spinner";
import type { GitStatus } from "./feature";
import { gitSummary, type Project } from "./projects";
import { exitOnClose } from "../../ui/motion";
import "../../ui/Menu.css";
import "./ProjectSwitcher.css";

export type ProjectChoice = { all: true } | { path: string };

const SHORTCUTS = 9;

export function AllProjectsIcon() {
  return (
    <span class="all-projects-icon" aria-hidden="true">
      <span data-tone="0" />
      <span data-tone="1" />
      <span data-tone="2" />
      <span data-tone="3" />
    </span>
  );
}

function LooseTile() {
  return (
    <span class="project-tile none" aria-hidden="true">
      <svg viewBox="0 0 16 16">
        <path d="M2.5 9.5h3l1 1.5h3l1-1.5h3M2.5 9.5 4 4h8l1.5 5.5v3h-11z" />
      </svg>
    </span>
  );
}

export function ProjectTile(props: { project: Project }) {
  return (
    <Show when={props.project.path} fallback={<LooseTile />}>
      <span class="project-tile" data-tone={props.project.tone} aria-hidden="true">
        {props.project.initials}
      </span>
    </Show>
  );
}

type Entry = { kind: "all" } | { kind: "project"; project: Project } | { kind: "loose" } | { kind: "folder" };

export function ProjectSwitcher(props: {
  projects: Project[];
  selected: Project;
  all: boolean;
  sessionCount?: number;
  counting: boolean;
  git?: GitStatus | null;
  gitLoading: boolean;
  loose: number;
  liveKeys: Set<string>;
  onPick(choice: ProjectChoice): void;
  onNewProject(): void;
  onContextMenu(e: MouseEvent, trigger: HTMLElement): void;
}) {
  const id = createUniqueId();
  let root!: HTMLDivElement;
  let trigger!: HTMLButtonElement;
  let filterInput: HTMLInputElement | undefined;
  const [open, setOpen] = createSignal(false);
  const [filter, setFilter] = createSignal("");
  const [active, setActive] = createSignal(0);

  const matches = (name: string) => name.toLowerCase().includes(filter().trim().toLowerCase());
  const shown = () => props.projects.filter((project) => matches(project.name));
  const shortcut = (project: Project) => {
    const index = props.projects.findIndex((other) => other.key === project.key);
    return index < SHORTCUTS ? `Ctrl ${index + 1}` : undefined;
  };
  const selectedKey = () => (props.all ? null : props.selected.key);

  const entries = createMemo((): Entry[] => [
    ...(matches("All projects") ? [{ kind: "all" } as const] : []),
    ...shown().map((project) => ({ kind: "project", project }) as const),
    ...(props.loose > 0 ? [{ kind: "loose" } as const] : []),
    { kind: "folder" },
  ]);
  const optionId = (index: number) => `${id}-option-${index}`;
  const indexOf = (entry: Entry) => entries().indexOf(entry);

  const onOutside = (e: PointerEvent) => {
    if (!root.contains(e.target as Node)) close();
  };

  const show = () => {
    setFilter("");
    setActive(0);
    setOpen(true);
    addEventListener("pointerdown", onOutside, true);
    queueMicrotask(() => filterInput?.focus());
  };

  function close(refocus = false) {
    setOpen(false);
    removeEventListener("pointerdown", onOutside, true);
    if (refocus) trigger.focus();
  }
  onCleanup(() => removeEventListener("pointerdown", onOutside, true));

  const run = (entry: Entry | undefined) => {
    if (!entry) return;
    if (entry.kind === "folder") {
      close();
      props.onNewProject();
      return;
    }
    close(true);
    if (entry.kind === "all") props.onPick({ all: true });
    else if (entry.kind === "loose") props.onPick({ path: "" });
    else props.onPick({ path: entry.project.path ?? "" });
  };

  const move = (to: number) => {
    const count = entries().length;
    const next = (to + count) % count;
    setActive(next);
    document.getElementById(optionId(next))?.scrollIntoView({ block: "nearest" });
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown") move(active() + 1);
    else if (e.key === "ArrowUp") move(active() - 1);
    else if (e.key === "Home") move(0);
    else if (e.key === "End") move(-1);
    else if (e.key === "Enter") run(entries()[active()]);
    else if (e.key === "Escape") close(true);
    else if (e.key === "Tab") return close();
    else return;
    e.preventDefault();
  };

  const Option = (props: { entry: Entry; current?: boolean; children: JSX.Element }) => {
    const index = () => indexOf(props.entry);
    return (
      <div
        id={optionId(index())}
        role="option"
        class="menu-item switch-item"
        classList={{ active: active() === index(), current: props.current }}
        aria-selected={active() === index()}
        onPointerMove={() => setActive(index())}
        onClick={() => run(props.entry)}
      >
        {props.children}
      </div>
    );
  };

  return (
    <div class="project-switcher" ref={root}>
      <button
        type="button"
        class="project-switch"
        ref={trigger}
        aria-haspopup="listbox"
        aria-expanded={open()}
        aria-label={`Project: ${props.all ? "All projects" : props.selected.name}`}
        data-tip="Switch project (Ctrl+P)"
        onClick={() => (open() ? close() : show())}
        onContextMenu={(e) => props.onContextMenu(e, trigger)}
      >
        <Show when={!props.all} fallback={<AllProjectsIcon />}>
          <ProjectTile project={props.selected} />
        </Show>
        <span class="project-switch-name">
          <b>{props.all ? "All projects" : props.selected.name}</b>
          <Show
            when={props.gitLoading || props.git !== undefined}
            fallback={
              <span>
                {props.all
                  ? `${props.projects.length} projects · `
                  : props.selected.parent
                    ? `${props.selected.parent} · `
                    : ""}
                <Show
                  when={props.sessionCount !== undefined}
                  fallback={
                    <Show when={props.counting}>
                      <Skeleton width="72px" style={{ "margin-top": "5px" }} />
                    </Show>
                  }
                >
                  {props.sessionCount === 0
                    ? "No sessions yet"
                    : `${props.sessionCount} ${props.sessionCount === 1 ? "session" : "sessions"}`}
                </Show>
              </span>
            }
          >
            <Show
              when={!props.gitLoading}
              fallback={
                <Show when={props.counting}>
                  <Skeleton width="96px" style={{ "margin-top": "5px" }} />
                </Show>
              }
            >
              <GitLine status={props.git ?? null} />
            </Show>
          </Show>
        </span>
        <svg class="menu-chevron" viewBox="0 0 16 16" aria-hidden="true">
          <path d="m4.5 6.5 3.5 3.5 3.5-3.5" />
        </svg>
      </button>
      <Show when={open()}>
        <div class="menu switch-menu" ref={(el) => exitOnClose(el)}>
          <input
            class="switch-filter"
            type="search"
            role="combobox"
            placeholder="Find a project"
            aria-label="Find a project"
            aria-expanded="true"
            aria-controls={`${id}-list`}
            aria-activedescendant={optionId(active())}
            aria-autocomplete="list"
            ref={filterInput}
            value={filter()}
            onInput={(e) => {
              setFilter(e.currentTarget.value);
              setActive(0);
            }}
            onKeyDown={onKeyDown}
          />
          <div id={`${id}-list`} role="listbox" aria-label="Projects" class="switch-list">
            <For each={entries()}>
              {(entry) => (
                <Switch>
                  <Match when={entry.kind === "all"}>
                    <Option entry={entry} current={props.all}>
                      <AllProjectsIcon />
                      <span class="switch-name">All projects</span>
                      <Check on={props.all} />
                      <kbd class="menu-kbd">Ctrl 0</kbd>
                    </Option>
                    <div class="menu-sep" role="presentation" />
                  </Match>
                  <Match when={entry.kind === "project" && entry.project}>
                    {(project) => (
                      <Option entry={entry} current={selectedKey() === project().key}>
                        <ProjectTile project={project()} />
                        <span class="switch-name" data-tip={project().path ?? undefined}>
                          {project().name}
                        </span>
                        <Show when={props.liveKeys.has(project().key)}>
                          <Spinner />
                        </Show>
                        <Check on={selectedKey() === project().key} />
                        <Show when={shortcut(project())}>{(keys) => <kbd class="menu-kbd">{keys()}</kbd>}</Show>
                      </Option>
                    )}
                  </Match>
                  <Match when={entry.kind === "loose"}>
                    <div class="menu-sep" role="presentation" />
                    <Option entry={entry} current={selectedKey() === ""}>
                      <LooseTile />
                      <span class="switch-name">Without a project</span>
                      <Check on={selectedKey() === ""} />
                      <span class="switch-count">{props.loose}</span>
                    </Option>
                  </Match>
                  <Match when={entry.kind === "folder"}>
                    <Show when={!props.loose}>
                      <div class="menu-sep" role="presentation" />
                    </Show>
                    <Option entry={entry}>
                      <svg class="switch-plus" viewBox="0 0 16 16" aria-hidden="true">
                        <path d="M8 3v10M3 8h10" />
                      </svg>
                      <span class="switch-name">Open a folder…</span>
                    </Option>
                  </Match>
                </Switch>
              )}
            </For>
          </div>
          <Show when={!shown().length && filter().trim()}>
            <p class="switch-empty" role="status">
              No project matches.
            </p>
          </Show>
        </div>
      </Show>
    </div>
  );
}

function Check(props: { on: boolean }) {
  return (
    <Show when={props.on}>
      <svg class="switch-check" viewBox="0 0 16 16" role="img" aria-label="current">
        <path d="M3.5 8.5l3 3 6-7" />
      </svg>
    </Show>
  );
}

function GitLine(props: { status: GitStatus | null }) {
  return (
    <Show when={props.status} fallback={<span class="project-git">Not a git folder</span>}>
      {(status) => {
        const summary = () => gitSummary(status());
        return (
          <span class="project-git" data-tip={summary().title}>
            <svg class="project-git-icon" viewBox="0 0 16 16" aria-hidden="true">
              <circle cx="4.5" cy="3.5" r="1.6" />
              <circle cx="4.5" cy="12.5" r="1.6" />
              <circle cx="11.5" cy="4.5" r="1.6" />
              <path d="M4.5 5.1v5.8M11.5 6.1c0 3.4-7 2.4-7 4.8" />
            </svg>
            <span class="project-git-branch" classList={{ detached: summary().detached }}>
              {summary().branch}
            </span>
            <Show when={summary().changed}>
              <span class="project-git-dot" aria-hidden="true" />
              <span>{summary().changed}</span>
            </Show>
            <Show when={summary().sync}>
              <span>{summary().changed ? `, ${summary().sync}` : summary().sync}</span>
            </Show>
          </span>
        );
      }}
    </Show>
  );
}
