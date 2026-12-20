import { invoke } from "@tauri-apps/api/core";
import { createMemo, createSignal, For, Show } from "solid-js";
import { Counts, createDiffLayout, FileDiffPane, ViewedBox } from "../session/ReviewPage";
import {
  fileKey,
  fileName,
  fileTip,
  groupByFolder,
  isGenerated,
  matchesFilter,
  setViewed,
  viewedFiles,
  type ChangedFile,
  type FileVersions,
} from "../session/review";
import { SearchIcon } from "./icons";
import type { PullDetail } from "./pulls";
import "../session/ReviewPage.css";

export function PullFiles(props: { repo: string; pull: PullDetail; focus?: string | null }) {
  let root!: HTMLDivElement;
  const layout = createDiffLayout(() => root);
  const place = () => `github:${props.repo}#${props.pull.number}`;
  const [filter, setFilter] = createSignal("");
  const [selected, setSelected] = createSignal(props.focus ?? props.pull.files[0]?.path ?? null);
  const [marks, setMarks] = createSignal(viewedFiles(place(), props.pull.files));

  const shown = createMemo(() => props.pull.files.filter((file) => matchesFilter(file, filter())));
  const groups = () => groupByFolder(shown().filter((file) => !isGenerated(file)));
  const generated = () => shown().filter(isGenerated);
  const current = () => props.pull.files.find((file) => file.path === selected());
  const isViewed = (file: ChangedFile) => marks().has(fileKey(file));
  const markViewed = (file: ChangedFile, on: boolean) => {
    setViewed(place(), file, on);
    setMarks(viewedFiles(place(), props.pull.files));
  };
  const load = (file: ChangedFile) =>
    invoke<FileVersions>("github_file_versions", {
      repo: props.repo,
      before: props.pull.mergeBase,
      after: props.pull.headSha,
      file: file.path,
      oldFile: file.oldPath,
      status: file.status,
    }).catch((error: unknown) => {
      throw new Error(
        typeof error === "object" && error && "message" in error
          ? String(error.message)
          : "Couldn't read it from GitHub.",
      );
    });

  const Row = (rowProps: { file: ChangedFile }) => (
    <div
      class="review-row"
      classList={{ current: rowProps.file.path === selected(), generated: isGenerated(rowProps.file) }}
    >
      <button
        type="button"
        class="review-file"
        aria-current={rowProps.file.path === selected() ? "true" : undefined}
        data-tip={fileTip(rowProps.file)}
        onClick={() => setSelected(rowProps.file.path)}
      >
        <span class={`review-status s-${rowProps.file.status}`}>{rowProps.file.status}</span>
        <span class="review-name">{fileName(rowProps.file.path)}</span>
        <span class="review-counts">
          <Show when={!isGenerated(rowProps.file)} fallback={<span class="review-muted">hidden</span>}>
            <Counts file={rowProps.file} />
          </Show>
        </span>
      </button>
      <ViewedBox
        on={isViewed(rowProps.file)}
        label={`Viewed ${rowProps.file.path}`}
        onChange={(on) => markViewed(rowProps.file, on)}
      />
    </div>
  );

  const viewedCount = () => props.pull.files.filter(isViewed).length;

  return (
    <div class="review-body pr-files" ref={root}>
      <aside class="review-files" aria-label="Changed files">
        <label class="review-filter">
          <SearchIcon />
          <input
            type="text"
            placeholder="Filter files"
            aria-label="Filter files"
            value={filter()}
            onInput={(e) => setFilter(e.currentTarget.value)}
          />
        </label>
        <div class="review-list">
          <For each={groups()}>
            {(group) => (
              <div role="group" aria-label={group.folder || "Project root"}>
                <div class="review-group" data-tip-cut data-tip={group.folder || undefined}>
                  {group.folder || "/"}
                </div>
                <For each={group.files}>{(file) => <Row file={file} />}</For>
              </div>
            )}
          </For>
          <Show when={generated().length}>
            <div role="group" aria-label="Generated">
              <div class="review-group plain">Generated</div>
              <For each={generated()}>{(file) => <Row file={file} />}</For>
            </div>
          </Show>
          <Show when={!shown().length}>
            <p class="review-none">No files match.</p>
          </Show>
        </div>
        <footer class="review-progress">
          <span>
            {viewedCount()} of {props.pull.files.length} viewed
          </span>
          <span class="review-bar" aria-hidden="true">
            <i style={{ width: `${props.pull.files.length ? (viewedCount() / props.pull.files.length) * 100 : 0}%` }} />
          </span>
        </footer>
      </aside>
      <Show when={current()} keyed>
        {(file) => (
          <FileDiffPane
            file={file}
            load={load}
            layout={layout()}
            beforeLabel={props.pull.base}
            afterLabel={props.pull.head}
            viewed={isViewed(file)}
            onViewed={(on) => markViewed(file, on)}
            threads={[]}
            showThread={() => null}
            onComment={() => {}}
          />
        )}
      </Show>
    </div>
  );
}
