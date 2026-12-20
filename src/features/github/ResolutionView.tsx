import { invoke } from "@tauri-apps/api/core";
import { createSignal, For, Show } from "solid-js";
import { createDiffLayout, FileDiffPane } from "../session/ReviewPage";
import { fileName, type ChangedFile, type FileVersions } from "../session/review";
import type { Resolution } from "./merge";
import "../session/ReviewPage.css";

const asChanged = (path: string): ChangedFile => ({
  path,
  oldPath: null,
  status: "M",
  added: 0,
  removed: 0,
  similarity: null,
});

/** Each conflicted file as git left it, markers and all, next to how it was resolved. */
export function ResolutionView(props: { worktree: string; resolution: Resolution }) {
  let root!: HTMLDivElement;
  const layout = createDiffLayout(() => root);
  const [selected, setSelected] = createSignal(props.resolution.files[0]?.path ?? null);
  const [viewed, setViewed] = createSignal<Set<string>>(new Set());
  const current = () => {
    const path = selected();
    return path && props.resolution.files.some((file) => file.path === path) ? asChanged(path) : null;
  };
  const load = (file: ChangedFile) =>
    invoke<FileVersions>("resolution_versions", {
      path: props.worktree,
      tree: props.resolution.tree,
      file: file.path,
      committed: props.resolution.committed,
    });
  const mark = (path: string, on: boolean) => {
    const next = new Set(viewed());
    if (on) next.add(path);
    else next.delete(path);
    setViewed(next);
  };

  return (
    <div class="review-body pr-files" ref={root}>
      <aside class="review-files" aria-label="Conflicted files">
        <div class="review-list">
          <For each={props.resolution.files}>
            {(file) => (
              <div class="review-row" classList={{ current: file.path === selected() }}>
                <button
                  type="button"
                  class="review-file"
                  aria-current={file.path === selected() ? "true" : undefined}
                  data-tip={file.path}
                  onClick={() => setSelected(file.path)}
                >
                  <span class={`review-status ${file.resolved ? "s-A" : "s-D"}`}>{file.resolved ? "✓" : "!"}</span>
                  <span class="review-name">{fileName(file.path)}</span>
                  <span class="review-counts">
                    <span class="review-muted">{file.resolved ? "resolved" : "conflicts left"}</span>
                  </span>
                </button>
              </div>
            )}
          </For>
        </div>
        <footer class="review-progress">
          <span>
            {props.resolution.files.filter((file) => file.resolved).length} of {props.resolution.files.length} resolved
            {props.resolution.committed ? " · committed, not pushed" : " · not committed yet"}
          </span>
        </footer>
      </aside>
      <Show when={current()} keyed>
        {(file) => (
          <FileDiffPane
            file={file}
            load={load}
            layout={layout()}
            beforeLabel="Conflicted"
            afterLabel="Resolved"
            viewed={viewed().has(file.path)}
            onViewed={(on) => mark(file.path, on)}
            threads={[]}
            showThread={() => null}
            onComment={() => {}}
          />
        )}
      </Show>
    </div>
  );
}
