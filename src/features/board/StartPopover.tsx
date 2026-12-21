import { createResource, createSignal, onCleanup, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { executeCommand } from "../../core";
import { SelectMenu } from "../../ui/SelectMenu";
import { branchFromMessage, type Branches } from "../session";
import type { Card } from "./cards";
import "./StartPopover.css";

export interface StartChoice {
  branch: string;
  startFrom: string;
  runSetupScript: boolean;
}

const EDGE = 8;

export function StartPopover(props: {
  card: Card;
  project: string;
  anchor: HTMLElement;
  onStart(choice: StartChoice): void;
  onClose(): void;
}) {
  let popover!: HTMLDivElement;
  let branchInput!: HTMLInputElement;
  const returnTo = document.activeElement as HTMLElement | null;
  const [branch, setBranch] = createSignal(branchFromMessage(props.card.title) || "feat/task");
  const [base, setBase] = createSignal<string | null>(null);
  const [runScript, setRunScript] = createSignal(true);
  const [branches] = createResource(() =>
    executeCommand<Branches>("project.listBranches", { repo: props.project }).catch(() => null),
  );
  const [script] = createResource(() =>
    executeCommand<string | null>("project.readSetupScript", { repo: props.project }).catch(() => null),
  );
  const startFrom = () => base() ?? branches()?.current ?? branches()?.all[0] ?? "HEAD";
  const valid = () => !!branch().trim() && !/\s/.test(branch().trim());

  const close = () => {
    props.onClose();
    returnTo?.focus();
  };
  const start = () => {
    if (!valid()) return;
    props.onClose();
    props.onStart({ branch: branch().trim(), startFrom: startFrom(), runSetupScript: runScript() && !!script() });
  };

  const onOutside = (e: PointerEvent) => {
    const target = e.target as Element;
    if (!popover.contains(target) && !target.closest(".menu")) close();
  };
  onMount(() => {
    const box = props.anchor.getBoundingClientRect();
    const own = popover.getBoundingClientRect();
    popover.style.left = `${Math.max(EDGE, Math.min(box.left, innerWidth - own.width - EDGE))}px`;
    const below = box.bottom + 6;
    popover.style.top = `${below + own.height > innerHeight - EDGE ? Math.max(EDGE, box.top - own.height - 6) : below}px`;
    branchInput.focus();
    branchInput.select();
    addEventListener("pointerdown", onOutside, true);
  });
  onCleanup(() => removeEventListener("pointerdown", onOutside, true));

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") close();
    else if (e.key === "Enter" && e.target === branchInput) start();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <Portal>
      <div
        class="start-popover"
        role="dialog"
        aria-labelledby="start-popover-title"
        ref={popover}
        onKeyDown={onKeyDown}
      >
        <b id="start-popover-title">Start in a new worktree</b>
        <label class="start-field">
          <span>Branch</span>
          <input
            ref={branchInput}
            class="start-input mono"
            value={branch()}
            spellcheck={false}
            onInput={(e) => setBranch(e.currentTarget.value)}
          />
        </label>
        <div class="start-row">
          <span class="muted">From</span>
          <SelectMenu
            label="Start from"
            value={startFrom()}
            text={startFrom()}
            below
            options={(branches()?.all ?? [startFrom()]).map((name) => ({ value: name, label: name }))}
            onSelect={setBase}
          />
          <span class="start-gap" />
          <Show when={script()}>
            <label class="start-check">
              <input type="checkbox" checked={runScript()} onChange={(e) => setRunScript(e.currentTarget.checked)} />
              Run setup script
            </label>
          </Show>
        </div>
        <div class="start-foot">
          <button type="button" class="board-button ghost" onClick={close}>
            Cancel
          </button>
          <button type="button" class="board-button primary" disabled={!valid()} onClick={start}>
            Start
          </button>
        </div>
      </div>
    </Portal>
  );
}
