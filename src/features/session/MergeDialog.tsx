import { createResource, createSignal, For, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { executeCommand } from "../../core";
import { Spinner } from "../../ui/Spinner";
import { exitDialog } from "../../ui/motion";
import "../../ui/Confirm.css";
import { canMerge, checkRows, type CheckRow, type MergeCheck, type Merged } from "./merge";
import "./CommitDialog.css";
import "./MergeDialog.css";

export function MergeDialog(props: {
  path: string;
  onClose(): void;
  onMerged(merged: Merged): void;
  onCommit?(): void;
  onResolve?(check: MergeCheck): void;
}) {
  let dialog!: HTMLDivElement;
  let cancel!: HTMLButtonElement;
  const returnTo = document.activeElement as HTMLElement | null;
  const [check, { refetch }] = createResource(
    () => props.path,
    (path) => executeCommand<MergeCheck>("project.checkMerge", { path }),
  );
  const [merging, setMerging] = createSignal(false);
  const [error, setError] = createSignal("");

  onMount(() => cancel.focus());

  const close = () => {
    props.onClose();
    returnTo?.focus();
  };
  const ready = () => {
    const found = check.latest;
    return !!found && !check.loading && canMerge(found) && !merging();
  };
  const merge = async () => {
    if (!ready()) return;
    setMerging(true);
    setError("");
    try {
      const merged = await executeCommand<Merged>("project.merge", { path: props.path });
      props.onMerged(merged);
      returnTo?.focus();
    } catch (reason) {
      setError(String(reason));
      setMerging(false);
      void refetch();
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === "Tab") {
      const stops = [...dialog.querySelectorAll<HTMLElement>("button:not(:disabled)")];
      const index = stops.indexOf(document.activeElement as HTMLElement);
      const next = stops[(index + (e.shiftKey ? -1 : 1) + stops.length) % stops.length];
      e.preventDefault();
      next?.focus();
    }
  };

  const action = (row: CheckRow) => {
    const found = check.latest;
    if ((row.ok && !row.note) || !found) return null;
    if (row.kind === "committed" && found.uncommitted && props.onCommit) {
      const commit = props.onCommit;
      return (
        <button type="button" class="merge-act" onClick={() => commit()}>
          Commit…
        </button>
      );
    }
    if (row.kind === "conflicts" && props.onResolve) {
      const resolve = props.onResolve;
      return (
        <button type="button" class="merge-act" onClick={() => resolve(found)}>
          Ask Claude to resolve
        </button>
      );
    }
    return null;
  };

  return (
    <Portal>
      <div class="confirm-layer" ref={exitDialog} onKeyDown={onKeyDown}>
        <div class="confirm-scrim" onPointerDown={close} />
        <div class="confirm merge-dialog" role="dialog" aria-modal="true" aria-labelledby="merge-title" ref={dialog}>
          <h2 id="merge-title">Merge into {check.latest?.target ?? "main"}</h2>
          <div class="merge-checks" aria-busy={check.loading}>
            <Show
              when={check.latest}
              fallback={
                <Show when={!check.error}>
                  <div class="merge-row">
                    <Spinner />
                    <span>Checking the branch</span>
                  </div>
                </Show>
              }
            >
              {(found) => (
                <For each={checkRows(found())}>
                  {(row) => (
                    <div class="merge-row" classList={{ bad: !row.ok }}>
                      <Show
                        when={row.ok && !row.note}
                        fallback={<span class={row.note ? "merge-note" : "merge-bad"} aria-hidden="true" />}
                      >
                        <svg class="merge-ok" viewBox="0 0 16 16" aria-hidden="true">
                          <path d="M3.5 8.5l3 3 6-7" />
                        </svg>
                      </Show>
                      <span class="merge-label">
                        <span data-tip={row.kind === "conflicts" && !row.ok ? found().conflicts.join("\n") : undefined}>
                          {row.label}
                        </span>
                        <Show when={(!row.ok || row.note) && row.detail}>
                          <small>{row.detail}</small>
                        </Show>
                      </span>
                      <Show when={row.ok && !row.note && row.detail}>
                        <span class="merge-detail">{row.detail}</span>
                      </Show>
                      {action(row)}
                    </div>
                  )}
                </For>
              )}
            </Show>
          </div>
          <Show when={error() || check.error}>
            <p class="commit-error" role="alert">
              {error() || String(check.error)}
            </p>
          </Show>
          <div class="confirm-foot commit-foot">
            <span class="commit-hint">Local only. Nothing is pushed.</span>
            <button type="button" class="confirm-cancel" ref={cancel} onClick={close}>
              Cancel
            </button>
            <button type="button" class="confirm-action" disabled={!ready()} onClick={() => void merge()}>
              <Show when={merging()} fallback="Merge">
                Merging
              </Show>
            </button>
          </div>
        </div>
      </div>
    </Portal>
  );
}
