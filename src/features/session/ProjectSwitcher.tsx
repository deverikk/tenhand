import { createSignal, For, onCleanup, Show } from "solid-js";
import { Spinner } from "../../ui/Spinner";
import type { Project } from "./projects";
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

export function ProjectSwitcher(props: {
  projects: Project[];
  selected: Project;
  all: boolean;
  sessionCount: number;
  loose: number;
  runningKey: string | null;
  onPick(choice: ProjectChoice): void;
  onNewProject(): void;
  onContextMenu(e: MouseEvent, trigger: HTMLElement): void;
}) {
  let root!: HTMLDivElement;
  let trigger!: HTMLButtonElement;
  let menu: HTMLDivElement | undefined;
  let filterInput: HTMLInputElement | undefined;
  const [open, setOpen] = createSignal(false);
  const [filter, setFilter] = createSignal("");

  const matches = (name: string) => name.toLowerCase().includes(filter().trim().toLowerCase());
  const shown = () => props.projects.filter((project) => matches(project.name));
  const shortcut = (project: Project) => {
    const index = props.projects.findIndex((other) => other.key === project.key);
    return index < SHORTCUTS ? `Ctrl ${index + 1}` : undefined;
  };
  const items = () => [...(menu?.querySelectorAll<HTMLElement>("[role^=menuitem]") ?? [])];

  const onOutside = (e: PointerEvent) => {
    if (!root.contains(e.target as Node)) close();
  };

  const show = () => {
    setFilter("");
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

  const pick = (choice: ProjectChoice) => {
    close(true);
    props.onPick(choice);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const list = items();
    const index = list.indexOf(document.activeElement as HTMLElement);
    const focusAt = (i: number) => list[(i + list.length) % list.length]?.focus();
    if (e.key === "ArrowDown") focusAt(index + 1);
    else if (e.key === "ArrowUp") focusAt(index < 0 ? -1 : index - 1);
    else if (e.key === "Escape") close(true);
    else if (e.key === "Tab") return close();
    else if (e.key === "Enter" && document.activeElement === filterInput) list[0]?.click();
    else return;
    e.preventDefault();
  };

  const selectedKey = () => (props.all ? null : props.selected.key);

  return (
    <div class="project-switcher" ref={root}>
      <button
        type="button"
        class="project-switch"
        ref={trigger}
        aria-haspopup="menu"
        aria-expanded={open()}
        aria-label={`Project: ${props.all ? "All projects" : props.selected.name}`}
        title="Switch project (Ctrl P)"
        onClick={() => (open() ? close() : show())}
        onContextMenu={(e) => props.onContextMenu(e, trigger)}
      >
        <Show when={!props.all} fallback={<AllProjectsIcon />}>
          <ProjectTile project={props.selected} />
        </Show>
        <span class="project-switch-name">
          <b>{props.all ? "All projects" : props.selected.name}</b>
          <span>
            {props.all
              ? `${props.projects.length} projects · `
              : props.selected.parent
                ? `${props.selected.parent} · `
                : ""}
            {props.sessionCount} {props.sessionCount === 1 ? "session" : "sessions"}
          </span>
        </span>
        <svg class="menu-chevron" viewBox="0 0 16 16" aria-hidden="true">
          <path d="m4.5 6.5 3.5 3.5 3.5-3.5" />
        </svg>
      </button>
      <Show when={open()}>
        <div class="menu switch-menu" role="menu" aria-label="Projects" ref={menu} onKeyDown={onKeyDown}>
          <input
            class="switch-filter"
            type="search"
            placeholder="Find a project"
            aria-label="Find a project"
            ref={filterInput}
            value={filter()}
            onInput={(e) => setFilter(e.currentTarget.value)}
          />
          <Show when={matches("All projects")}>
            <button
              type="button"
              role="menuitemradio"
              class="menu-item switch-item"
              aria-checked={props.all}
              onClick={() => pick({ all: true })}
            >
              <AllProjectsIcon />
              <span class="switch-name">All projects</span>
              <kbd class="menu-kbd">Ctrl 0</kbd>
            </button>
            <div class="menu-sep" role="separator" />
          </Show>
          <For each={shown()}>
            {(project) => (
              <button
                type="button"
                role="menuitemradio"
                class="menu-item switch-item"
                aria-checked={selectedKey() === project.key}
                title={project.path ?? undefined}
                onClick={() => pick({ path: project.path ?? "" })}
              >
                <ProjectTile project={project} />
                <span class="switch-name">{project.name}</span>
                <Show when={props.runningKey === project.key}>
                  <Spinner />
                </Show>
                <Show when={selectedKey() === project.key}>
                  <svg class="switch-check" viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M3.5 8.5l3 3 6-7" />
                  </svg>
                </Show>
                <Show when={shortcut(project)}>{(keys) => <kbd class="menu-kbd">{keys()}</kbd>}</Show>
              </button>
            )}
          </For>
          <Show when={!shown().length && filter().trim()}>
            <p class="switch-empty">No project matches.</p>
          </Show>
          <div class="menu-sep" role="separator" />
          <Show when={props.loose > 0}>
            <button
              type="button"
              role="menuitemradio"
              class="menu-item switch-item"
              aria-checked={selectedKey() === ""}
              onClick={() => pick({ path: "" })}
            >
              <LooseTile />
              <span class="switch-name">Without a project</span>
              <span class="switch-count">{props.loose}</span>
            </button>
          </Show>
          <button
            type="button"
            role="menuitem"
            class="menu-item switch-item"
            onClick={() => {
              close();
              props.onNewProject();
            }}
          >
            <svg class="switch-plus" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M8 3v10M3 8h10" />
            </svg>
            <span class="switch-name">Open a folder…</span>
          </button>
        </div>
      </Show>
    </div>
  );
}
