import { createEffect, createMemo, createResource, createSignal, For, Match, Show, Switch } from "solid-js";
import { executeCommand } from "../../core";
import { listGroups, placeText, tagFor, tickState, type Choice, type PendingFile, type TickState } from "./commitFiles";
import { MergeDiff } from "./MergeDiff";
import { fileName, type FileVersions } from "./review";

export function Box(props: { state: TickState }) {
  return (
    <span class="commit-box" classList={{ on: props.state !== "false" }}>
      <Show when={props.state !== "false"}>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d={props.state === "mixed" ? "M4 8h8" : "M3.5 8.5l3 3 6-7"} />
        </svg>
      </Show>
    </span>
  );
}

function Changes(props: { path: string; file: PendingFile }) {
  const [versions] = createResource(
    () => ({ ...props.file }),
    (file) =>
      executeCommand<FileVersions>("project.fileVersions", {
        path: props.path,
        commit: "HEAD",
        file: file.path,
        oldFile: file.oldPath,
        status: file.status,
      }),
  );
  const text = () => {
    const shown = versions.error ? undefined : versions();
    return shown && !shown.binary && !shown.tooBig ? shown : null;
  };
  return (
    <div class="commit-changes" tabIndex={0} role="region" aria-label={`Changes in ${props.file.path}`}>
      <Switch>
        <Match when={versions.error}>
          <p class="commit-changes-note">{String(versions.error)}</p>
        </Match>
        <Match when={versions()?.binary}>
          <p class="commit-changes-note">This isn't a text file, so there are no lines to compare.</p>
        </Match>
        <Match when={versions()?.tooBig}>
          <p class="commit-changes-note">This file is too big to show here.</p>
        </Match>
        <Match when={text()} keyed>
          {(shown) => (
            <MergeDiff
              path={props.file.path}
              before={shown.before ?? ""}
              after={shown.after ?? ""}
              layout="unified"
              beforeLabel="Last commit"
              afterLabel="This folder"
              threads={[]}
              showThread={() => null}
              onComment={() => {}}
            />
          )}
        </Match>
      </Switch>
    </div>
  );
}

export function CommitFileList(props: {
  path: string;
  choice: Choice;
  never: ReadonlySet<string>;
  onTick(paths: string[], on: boolean): void;
}) {
  let list!: HTMLDivElement;
  const [shown, setShown] = createSignal<string | null>(null);
  const byPath = createMemo(() => new Map(props.choice.files.map((file) => [file.path, file])));
  const groups = createMemo(() => listGroups(props.choice.files));
  const paths = () => props.choice.files.map((file) => file.path);
  const allState = () => tickState(paths(), props.choice.ticked);
  const tickable = () => paths().filter((path) => !props.never.has(path));

  const toggle = (some: string[]) => {
    const free = some.length === 1 ? some : some.filter((path) => !props.never.has(path));
    if (tickState(free, props.choice.ticked) === "true") props.onTick(some, false);
    else props.onTick(free, true);
  };
  const show = (path: string) => setShown((now) => (now === path ? null : path));

  const rows = () => [...list.querySelectorAll<HTMLElement>("[data-row]")];
  const makeStop = (row: HTMLElement) => {
    for (const other of rows()) other.tabIndex = other === row ? 0 : -1;
  };
  createEffect(() => {
    groups();
    const all = rows();
    if (all.length && !all.some((row) => row.tabIndex === 0)) all[0].tabIndex = 0;
  });

  const onKeyDown = (e: KeyboardEvent) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>("[data-row]");
    if (!row || row !== e.target) return;
    if (e.ctrlKey && !e.altKey && e.key.toLowerCase() === "a") {
      e.preventDefault();
      props.onTick(tickable(), true);
      return;
    }
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const all = rows();
    const at = all.indexOf(row);
    const moves: Record<string, number> = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: all.length - 1 };
    if (e.key in moves) {
      e.preventDefault();
      all[Math.min(all.length - 1, Math.max(0, moves[e.key]))].focus();
    } else if (e.key === " ") {
      e.preventDefault();
      row.querySelector<HTMLElement>(".commit-box")?.click();
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (row.dataset.row) show(row.dataset.row);
    }
  };

  const FileRow = (row: { path: string; grouped: boolean }) => {
    const file = () => byPath().get(row.path);
    return (
      <Show when={file()}>
        {(found) => {
          const ticked = () => props.choice.ticked.has(row.path);
          const tag = () => tagFor(found(), props.choice.marks.get(row.path), props.never);
          return (
            <>
              <div
                class="commit-row"
                classList={{ grouped: row.grouped }}
                data-row={row.path}
                role="checkbox"
                tabIndex={-1}
                aria-checked={ticked()}
                aria-expanded={shown() === row.path}
                aria-label={[row.path, tag()].filter(Boolean).join(", ")}
                onClick={(e) => ((e.target as Element).closest(".commit-box") ? toggle([row.path]) : show(row.path))}
              >
                <Box state={ticked() ? "true" : "false"} />
                <span class="commit-name" data-tip={row.path}>
                  {fileName(row.path)}
                </span>
                <span class="commit-place">{placeText(found(), row.grouped)}</span>
                <Show when={tag()}>
                  <span class="commit-tag">{tag()}</span>
                </Show>
                <span class="commit-counts">
                  <Show when={found().added}>
                    <span class="commit-added">+{found().added}</span>
                  </Show>
                  <Show when={found().removed}>
                    <span class="commit-removed">−{found().removed}</span>
                  </Show>
                </span>
              </div>
              <Show when={shown() === row.path}>
                <Changes path={props.path} file={found()} />
              </Show>
            </>
          );
        }}
      </Show>
    );
  };

  return (
    <div
      class="commit-files"
      role="group"
      aria-label="Files to commit"
      ref={list}
      onKeyDown={onKeyDown}
      onFocusIn={(e) => {
        const row = (e.target as HTMLElement).closest<HTMLElement>("[data-row]");
        if (row) makeStop(row);
      }}
    >
      <div class="commit-all">
        <div
          class="commit-row"
          data-row=""
          role="checkbox"
          tabIndex={-1}
          aria-checked={allState()}
          aria-label="All changes"
          onClick={() => toggle(paths())}
        >
          <Box state={allState()} />
          <span class="commit-name">All changes</span>
          <span class="commit-place">
            {props.choice.ticked.size} of {props.choice.files.length} ticked
          </span>
        </div>
      </div>
      <div class="commit-rows">
        <For each={groups().map((group) => group.folder ?? "\0")}>
          {(folder) => {
            const group = () => groups().find((one) => (one.folder ?? "\0") === folder);
            const inside = () => group()?.paths ?? [];
            const ticked = () => inside().filter((path) => props.choice.ticked.has(path)).length;
            return (
              <>
                <Show when={folder !== "\0"}>
                  <div
                    class="commit-row folder"
                    data-row=""
                    role="checkbox"
                    tabIndex={-1}
                    aria-checked={tickState(inside(), props.choice.ticked)}
                    aria-label={folder || "Project root"}
                    onClick={() => toggle(inside())}
                  >
                    <Box state={tickState(inside(), props.choice.ticked)} />
                    <span class="commit-name">{folder || "Project root"}</span>
                    <span class="commit-place">
                      {ticked()} of {inside().length} {inside().length === 1 ? "file" : "files"}
                    </span>
                  </div>
                </Show>
                <For each={inside()}>{(path) => <FileRow path={path} grouped={folder !== "\0"} />}</For>
              </>
            );
          }}
        </For>
      </div>
    </div>
  );
}
