import { createSignal, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { executeCommand } from "../../core";
import "../../ui/Confirm.css";
import { Switch } from "../../ui/SettingRow";
import { exitDialog } from "../../ui/motion";
import { board } from "./cards";
import { branchForIssue, setStartingIssue, startingIssue, taskFromIssue, type IssueToStart } from "./issue";
import { defaultChoice, startCard } from "./startCard";
import "./TaskDialog.css";
import "./PullDialog.css";

export function IssueOverlay() {
  return (
    <Show when={startingIssue()}>
      {(issue) => <IssueDialog issue={issue()} onClose={() => setStartingIssue(null)} />}
    </Show>
  );
}

function IssueDialog(props: { issue: IssueToStart; onClose(): void }) {
  let taskInput!: HTMLTextAreaElement;
  const returnTo = document.activeElement as HTMLElement | null;
  const [task, setTask] = createSignal(taskFromIssue(props.issue));
  const [branch, setBranch] = createSignal(branchForIssue(props.issue));
  const [planFirst, setPlanFirst] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal("");

  onMount(() => taskInput.focus());

  const close = () => {
    props.onClose();
    returnTo?.focus();
  };
  const canSave = () => !!board.project() && !!task().trim() && !busy();

  const save = async (start: boolean) => {
    const repo = board.project();
    if (!repo || !canSave() || (start && !branch().trim())) return;
    setBusy(true);
    setError("");
    try {
      const card = await board.create({
        title: props.issue.title,
        prompt: task(),
        planFirst: planFirst(),
        waitsFor: null,
        autoStart: false,
        issue: props.issue.number,
      });
      if (start) {
        const choice = await defaultChoice(card, repo);
        await startCard(card, { ...choice, branch: branch().trim() });
      }
      close();
      void executeCommand("board.show");
    } catch (reason) {
      setError(String(reason));
      setBusy(false);
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") close();
    else if (e.key === "Enter" && e.ctrlKey) void save(true);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <Portal>
      <div class="confirm-layer" ref={exitDialog} onKeyDown={onKeyDown}>
        <div class="confirm-scrim" onPointerDown={close} />
        <div class="confirm task-dialog" role="dialog" aria-modal="true" aria-labelledby="issue-dialog-title">
          <h2 id="issue-dialog-title">Start an agent on #{props.issue.number}</h2>
          <div class="task-fields">
            <label class="task-field">
              <span class="task-label pull-label">
                Task<span class="muted">From the issue and its comments</span>
              </span>
              <textarea
                ref={taskInput}
                class="task-input area"
                rows={7}
                value={task()}
                onInput={(e) => setTask(e.currentTarget.value)}
              />
            </label>
            <label class="task-field">
              <span class="task-label">Branch</span>
              <input class="task-input mono" value={branch()} onInput={(e) => setBranch(e.currentTarget.value)} />
            </label>
            <div class="task-options">
              <Switch label="Plan first" checked={planFirst()} onChange={setPlanFirst} />
              <span>Plan first</span>
              <span class="muted">The agent writes a plan for you to approve before it changes anything.</span>
            </div>
          </div>
          <Show when={error() || (!board.project() && "Open the project in the sidebar first.")}>
            {(shown) => (
              <p class="task-error" role="alert">
                {shown()}
              </p>
            )}
          </Show>
          <div class="confirm-foot">
            <span class="pull-hint muted">Makes a card in Backlog and starts it.</span>
            <button type="button" class="confirm-cancel" onClick={close}>
              Cancel
            </button>
            <button type="button" class="confirm-cancel" disabled={!canSave()} onClick={() => void save(false)}>
              Add to Backlog
            </button>
            <button
              type="button"
              class="confirm-action"
              disabled={!canSave() || !branch().trim()}
              onClick={() => void save(true)}
            >
              {busy() ? "Starting…" : "Start agent"}
            </button>
          </div>
        </div>
      </div>
    </Portal>
  );
}
