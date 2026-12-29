import { For, Show, type Component } from "solid-js";
import { Dynamic } from "solid-js/web";
import { executeCommand, ownWindow, panes, withShortcut, workspace } from "../../core";
import { current } from "./current";
import "./ViewBar.css";

interface View {
  pane: string;
  label: string;
  command: string;
  icon?: Component;
}

const FolderIcon = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d="M2.5 12.5v-9h4l1.5 2h5.5v7z" />
  </svg>
);

const VIEWS: View[] = [
  { pane: "terminal", label: "Terminal", command: "terminal.toggle" },
  { pane: "diff", label: "Diff", command: "session.review" },
  { pane: "file", label: "Files", command: "session.goToFile", icon: FolderIcon },
  { pane: "artifacts", label: "Artifacts", command: "artifacts.show" },
  { pane: "preview", label: "Preview", command: "preview.open" },
];

const isRight = (pane: string) => panes.get(pane)?.place === "right";

function toggle({ pane, command }: View) {
  if (workspace.isOnScreen(pane)) return workspace.close(pane);
  const beside = isRight(pane) && panes.all().find(({ id }) => id !== pane && isRight(id) && workspace.isOpen(id));
  if (beside) workspace.open(pane, { tabWith: beside.id });
  executeCommand(command).catch((error) => console.error(`[views] could not open "${pane}"`, error));
}

function onKeyDown(e: KeyboardEvent & { currentTarget: HTMLElement }) {
  const buttons = [...e.currentTarget.querySelectorAll("button")];
  const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
  const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: buttons.length - 1 }[e.key];
  if (to === undefined) return;
  e.preventDefault();
  e.stopPropagation();
  buttons[(to + buttons.length) % buttons.length].focus();
}

function onFocusIn(e: FocusEvent & { currentTarget: HTMLElement }) {
  for (const button of e.currentTarget.querySelectorAll("button")) button.tabIndex = button === e.target ? 0 : -1;
}

/** Opens and closes the views beside the chat. */
export function ViewBar() {
  const views = () => VIEWS.filter(({ pane }) => panes.get(pane));
  return (
    <Show when={!ownWindow && !current.onPage()}>
      <div class="view-bar" role="toolbar" aria-label="Views" onKeyDown={onKeyDown} onFocusIn={onFocusIn}>
        <For each={views()}>
          {(view, index) => (
            <button
              type="button"
              class="view-bar-item"
              tabIndex={index() ? -1 : 0}
              aria-label={view.label}
              aria-pressed={workspace.isOnScreen(view.pane)}
              data-tip={withShortcut(view.label, view.command)}
              onClick={() => toggle(view)}
            >
              <Dynamic component={view.icon ?? panes.get(view.pane)?.icon} />
              <span>{view.label}</span>
            </button>
          )}
        </For>
      </div>
    </Show>
  );
}
