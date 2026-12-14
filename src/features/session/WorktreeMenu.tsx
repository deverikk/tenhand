import { Show } from "solid-js";
import { Segmented } from "../../ui/Segmented";
import { SelectMenu } from "../../ui/SelectMenu";
import { createPopover } from "./SessionOptions";
import { shortPath, worktreePath } from "./worktrees";
import "./WorktreeMenu.css";

export type Where = "worktree" | "checkout";

const WHERE_OPTIONS = [
  { value: "worktree" as const, label: "New worktree" },
  { value: "checkout" as const, label: "This checkout" },
];

const BranchIcon = () => (
  <svg class="worktree-icon" viewBox="0 0 16 16" aria-hidden="true">
    <circle cx="4.5" cy="3.5" r="1.6" />
    <circle cx="4.5" cy="12.5" r="1.6" />
    <circle cx="11.5" cy="4.5" r="1.6" />
    <path d="M4.5 5.1v5.8M11.5 6.1c0 3.4-7 2.4-7 4.8" />
  </svg>
);

const keepArrows = (e: KeyboardEvent) => {
  if (e.key.startsWith("Arrow")) e.stopPropagation();
};

export function WorktreeMenu(props: {
  project: string;
  where: Where;
  branch: string;
  startFrom: string;
  branches: string[];
  onWhere(where: Where): void;
  onBranch(branch: string): void;
  onStartFrom(branch: string): void;
}) {
  const popover = createPopover();
  let input: HTMLInputElement | undefined;
  const label = () => (props.where === "worktree" ? "New worktree" : "This checkout");
  const path = () => worktreePath(props.project, props.branch);

  const toggle = () => {
    popover.toggle();
    if (popover.open() && props.where === "worktree") queueMicrotask(() => input?.focus());
  };

  return (
    <div class="session-options" ref={popover.root}>
      <button
        type="button"
        class="worktree-trigger"
        ref={popover.trigger}
        aria-haspopup="dialog"
        aria-expanded={popover.open()}
        data-tip={props.where === "worktree" && props.branch ? `Runs on ${props.branch}` : undefined}
        onClick={toggle}
      >
        <BranchIcon />
        {label()}
      </button>
      <popover.Panel class="worktree-panel" label="Where it runs">
        <div class="worktree-field">
          <span class="worktree-label">Where it runs</span>
          <Segmented label="Where it runs" value={props.where} options={WHERE_OPTIONS} onChange={props.onWhere} />
        </div>
        <Show when={props.where === "worktree"}>
          <label class="worktree-field">
            <span class="worktree-label">Branch</span>
            <span class="worktree-input">
              <BranchIcon />
              <input
                ref={input}
                value={props.branch}
                placeholder="Named from your message"
                spellcheck={false}
                onInput={(e) => props.onBranch(e.currentTarget.value.replace(/\s+/g, "-"))}
                onKeyDown={(e) => {
                  keepArrows(e);
                  if (e.key !== "Enter") return;
                  e.preventDefault();
                  popover.close(true);
                }}
              />
            </span>
          </label>
          <div class="worktree-field">
            <span class="worktree-label">Start from</span>
            <SelectMenu
              label="Start from"
              value={props.startFrom}
              text={props.startFrom}
              options={props.branches.map((branch) => ({ value: branch, label: branch }))}
              below
              onSelect={props.onStartFrom}
            />
          </div>
          <Show when={props.branch}>
            <p class="worktree-path" data-tip-cut data-tip={path()}>
              {shortPath(path())}
            </p>
          </Show>
        </Show>
      </popover.Panel>
    </div>
  );
}
