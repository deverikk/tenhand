import { createMemo, createSignal, For, Index, Show } from "solid-js";
import { executeCommand } from "../../core";
import { FileTypeIcon } from "../../ui/FileTypeIcon";
import { Spinner } from "../../ui/Spinner";
import type { Turn } from "./messages";
import { fileName, folderOf } from "./review";
import {
  biggestChange,
  changeBar,
  filesGroups,
  filesLayout,
  filesText,
  hiddenPreview,
  rowLabel,
  turnFiles,
  type TurnFile,
} from "./turnFiles";
import "./FilesCard.css";

export const openDiff = (path?: string) =>
  void executeCommand("session.review", path ? { path } : undefined).catch((error) =>
    console.error("[session] could not open the diff", error),
  );

function Bar(props: { added: number | null; removed: number | null; biggest: number }) {
  return (
    <span class="files-bar" aria-hidden="true">
      <For each={changeBar(props.added, props.removed, props.biggest)}>{(square) => <i class={square} />}</For>
    </span>
  );
}

export function Counts(props: { added: number | null; removed: number | null }) {
  return (
    <Show when={props.added !== null}>
      <span class="files-num">
        <Show when={props.added}>
          <span class="files-added">+{props.added!.toLocaleString()}</span>
        </Show>
        <Show when={props.removed}>
          <span class="files-removed">−{props.removed!.toLocaleString()}</span>
        </Show>
      </span>
    </Show>
  );
}

const FileIcon = () => (
  <svg class="files-icon" viewBox="0 0 16 16" aria-hidden="true">
    <path d="M4 2h5l3 3v9H4z M9 2v3h3" />
  </svg>
);

const Chevron = (props: { down?: boolean; class?: string }) => (
  <svg class={`files-chevron ${props.class ?? ""}`} viewBox="0 0 16 16" aria-hidden="true">
    <path d={props.down ? "M4.5 6.5 8 10l3.5-3.5" : "M6 3.5 10.5 8 6 12.5"} />
  </svg>
);

function Row(props: { file: TurnFile; biggest: number; detail?: string; grouped?: boolean }) {
  const folder = () => folderOf(props.file.path);
  return (
    <button
      type="button"
      class="files-row"
      data-nav
      tabIndex={-1}
      aria-label={props.detail ? `${rowLabel(props.file)}, ${props.detail}` : rowLabel(props.file)}
      data-tip={props.file.path}
      onClick={() => openDiff(props.file.path)}
    >
      <Show when={!props.grouped} fallback={<span />}>
        <Show
          when={props.file.writing}
          fallback={
            <FileTypeIcon path={props.file.path}>
              <FileIcon />
            </FileTypeIcon>
          }
        >
          <Spinner />
        </Show>
      </Show>
      <span class="files-name">{fileName(props.file.path)}</span>
      <span class="files-folder" classList={{ plain: !!props.detail }}>
        <span>{props.detail ?? (props.grouped || !folder() ? "" : `${folder()}/`)}</span>
      </span>
      <Counts added={props.file.added} removed={props.file.removed} />
      <span class="files-extra">
        <Show when={props.file.status === "A"}>
          <span class="files-tag">new</span>
        </Show>
        <Show when={!props.file.writing}>
          <Bar added={props.file.added} removed={props.file.removed} biggest={props.biggest} />
        </Show>
        <Chevron class="files-go" />
      </span>
    </button>
  );
}

// Arrow keys move between rows, so the whole card is a single Tab stop.
function roving(e: KeyboardEvent) {
  const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
  if (!step) return;
  const items = [...(e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>("[data-nav]")];
  const at = items.indexOf(document.activeElement as HTMLElement);
  const next = items[Math.min(items.length - 1, Math.max(0, at + step))];
  if (!next) return;
  e.preventDefault();
  next.focus();
}

function onFocusIn(e: FocusEvent) {
  const target = (e.target as HTMLElement).closest<HTMLElement>("[data-nav]");
  if (!target) return;
  for (const item of (e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>("[data-nav]")) {
    item.tabIndex = item === target ? 0 : -1;
  }
}

const firstStop = (el: HTMLElement) =>
  queueMicrotask(() => {
    const items = [...el.querySelectorAll<HTMLElement>("[data-nav]")];
    if (!items.some((item) => item.tabIndex === 0) && items[0]) items[0].tabIndex = 0;
  });

function Rows(props: { files: TurnFile[]; biggest: number }) {
  const [expanded, setExpanded] = createSignal(false);
  const [opened, setOpened] = createSignal<ReadonlySet<string>>(new Set());
  const layout = () => filesLayout(props.files, expanded());
  const groups = () => (expanded() ? filesGroups(props.files) : null);
  const isOpen = (folder: string, index: number) =>
    opened().has(folder) || (index === 0 && !opened().has(`!${folder}`));
  const toggle = (folder: string, index: number) =>
    setOpened((all) => {
      const next = new Set(all);
      if (isOpen(folder, index)) {
        next.delete(folder);
        if (index === 0) next.add(`!${folder}`);
      } else {
        next.add(folder);
        next.delete(`!${folder}`);
      }
      return next;
    });

  const Group = (group: { key: string; label: string; files: TurnFile[]; index: number; folded?: boolean }) => (
    <>
      <div class="files-group">
        <svg class="files-folder-icon" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h3l1.5 1.5h4.5A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z" />
        </svg>
        {group.label}
        <span class="files-group-count">· {group.files.length}</span>
      </div>
      <Show
        when={isOpen(group.key, group.index)}
        fallback={
          <button
            type="button"
            class="files-more grouped"
            data-nav
            tabIndex={-1}
            aria-expanded="false"
            onClick={() => toggle(group.key, group.index)}
          >
            <Chevron />
            {filesText(group.files.length)}
            {group.folded ? ", folded" : ""}
          </button>
        }
      >
        <Index each={group.files}>{(file) => <Row file={file()} biggest={props.biggest} grouped />}</Index>
      </Show>
    </>
  );

  return (
    <div class="files-rows" ref={firstStop} onKeyDown={roving} onFocusIn={onFocusIn}>
      <Show
        when={groups()}
        fallback={
          <>
            <Index each={layout().rows}>{(file) => <Row file={file()} biggest={props.biggest} />}</Index>
            <Show when={layout().hidden.length}>
              <button
                type="button"
                class="files-more"
                data-nav
                tabIndex={-1}
                aria-expanded="false"
                onClick={() => setExpanded(true)}
              >
                <Chevron down />
                {layout().hidden.length} more {layout().hidden.length === 1 ? "file" : "files"}
                <span class="files-more-names">· {hiddenPreview(layout().hidden)}</span>
              </button>
            </Show>
          </>
        }
      >
        {(shown) => (
          <>
            <For each={shown().groups}>
              {(group, index) => (
                <Group
                  key={group.folder}
                  label={group.folder || "Project root"}
                  files={group.files as TurnFile[]}
                  index={index()}
                />
              )}
            </For>
            <Show when={shown().generated.length}>
              <Group key="\0generated" label="Lockfiles and generated" files={shown().generated} index={-1} folded />
            </Show>
          </>
        )}
      </Show>
    </div>
  );
}

/** What the turn changed, under its last message; each row opens that file's diff. */
export function FilesCard(props: { turn: Turn; cwd: string }) {
  const changes = createMemo(() => turnFiles(props.turn, props.cwd));
  const live = () => props.turn.status === "running";
  const biggest = () => biggestChange(changes().files);
  const count = () => changes().files.length;
  const [collapsed, setCollapsed] = createSignal(false);

  return (
    <Show when={count()}>
      <Show
        when={live() || count() > 1}
        fallback={
          <div class="files-card single">
            <div class="files-rows" ref={firstStop}>
              <Row file={changes().files[0]} biggest={biggest()} detail="1 file changed" />
            </div>
          </div>
        }
      >
        <section class="files-card" classList={{ live: live() }} aria-label={`${filesText(count())} changed`}>
          <div class="files-head">
            <Show when={live()}>
              <Spinner />
            </Show>
            <span class="files-title">
              {live() ? `Editing · ${filesText(count())} so far` : `${filesText(count())} changed`}
            </span>
            <span class="files-head-num">
              <Counts added={changes().added} removed={changes().removed} />
            </span>
            <Show when={!live()}>
              <Bar added={changes().added} removed={changes().removed} biggest={changes().added + changes().removed} />
            </Show>
            <span class="files-gap" />
            <Show when={!live()}>
              <button type="button" class="files-button" onClick={() => openDiff()}>
                Review changes
              </button>
            </Show>
            <Show when={count() > 5}>
              <button
                type="button"
                class="files-button square"
                aria-label={collapsed() ? "Show files" : "Hide files"}
                aria-expanded={!collapsed()}
                data-tip={collapsed() ? "Show files" : "Hide files"}
                onClick={() => setCollapsed((on) => !on)}
              >
                <Chevron down class={collapsed() ? "" : "up"} />
              </button>
            </Show>
          </div>
          <Show when={!collapsed()}>
            <Rows files={changes().files} biggest={biggest()} />
          </Show>
          <Show when={live()}>
            <p class="files-foot">Review opens when Claude stops editing.</p>
          </Show>
        </section>
      </Show>
    </Show>
  );
}
