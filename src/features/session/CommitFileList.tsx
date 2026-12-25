import { createEffect, createMemo, createResource, createSignal, For, Match, Show, Switch } from "solid-js";
import { executeCommand } from "../../core";
import { listGroups, placeText, tagFor, tickState, type Choice, type PendingFile, type TickState } from "./commitFiles";
import {
  canPick,
  countsOf,
  isPartial,
  onlyEndings,
  pickedText,
  placeOf,
  rowsOf,
  wholeNote,
  type Change,
  type Picks,
} from "./commitParts";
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

const LINES_SHOWN = 12;

function ChangeRow(props: { path: string; picks: Picks; change: Change; onPick(on: boolean): void; onSplit(): void }) {
  const [all, setAll] = createSignal(false);
  const rows = createMemo(() => rowsOf(props.picks, props.change));
  const long = () => rows().length > LINES_SHOWN + 2 && !all();
  const on = () => props.picks.on.has(props.change);
  return (
    <div class="commit-change">
      <div
        class="commit-row change"
        data-row={props.path}
        data-change
        role="checkbox"
        tabIndex={-1}
        aria-checked={on()}
        onClick={() => props.onPick(!on())}
      >
        <Box state={on() ? "true" : "false"} />
        <span class="commit-lines">
          <span class="commit-where">{placeOf(props.picks, props.change)}</span>
          <For each={long() ? rows().slice(0, LINES_SHOWN) : rows()}>
            {(row) => (
              <span class={`commit-line ${row.kind}`}>
                <span>{row.kind === "same" ? " " : row.kind === "added" ? "+" : "−"}</span>
                <span>{row.text}</span>
              </span>
            )}
          </For>
          <Show when={onlyEndings(props.picks, props.change)}>
            <span class="commit-where">Only the line ending changed</span>
          </Show>
        </span>
      </div>
      <Show when={long() || props.change.at.length > 1}>
        <div class="commit-change-more">
          <Show when={long()}>
            <button type="button" class="commit-small quiet" onClick={() => setAll(true)}>
              Show all {rows().length} lines
            </button>
          </Show>
          <Show when={props.change.at.length > 1}>
            <button
              type="button"
              class="commit-small quiet"
              data-tip="Pick its parts one by one"
              onClick={() => props.onSplit()}
            >
              Split
            </button>
          </Show>
        </div>
      </Show>
    </div>
  );
}

function WholeFile(props: { path: string; file: PendingFile }) {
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
      <p class="commit-changes-note">{wholeNote(props.file)}</p>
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
  open: ReadonlySet<string>;
  onTick(paths: string[], on: boolean): void;
  onOpen(path: string, on: boolean): void;
  onPick(path: string, change: Change, on: boolean): void;
  onSplit(path: string, change: Change): void;
}) {
  let list!: HTMLDivElement;
  const byPath = createMemo(() => new Map(props.choice.files.map((file) => [file.path, file])));
  const groups = createMemo(() => listGroups(props.choice.files));
  const paths = () => props.choice.files.map((file) => file.path);
  const allState = () => tickState(paths(), props.choice);
  const tickable = () => paths().filter((path) => !props.never.has(path));

  const toggle = (some: string[]) => {
    const free = some.length === 1 ? some : some.filter((path) => !props.never.has(path));
    if (tickState(free, props.choice) === "true") props.onTick(some, false);
    else props.onTick(free, true);
  };
  const flip = (path: string) => props.onOpen(path, !props.open.has(path));

  const rows = () => [...list.querySelectorAll<HTMLElement>("[data-row]")];
  const makeStop = (row: HTMLElement) => {
    for (const other of rows()) other.tabIndex = other === row ? 0 : -1;
  };
  createEffect(() => {
    groups();
    void [props.open, props.choice.parts];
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
    } else if (row.dataset.row) {
      const path = row.dataset.row;
      const change = "change" in row.dataset;
      const open = props.open.has(path);
      if (e.key === "Enter" && !change) flip(path);
      else if (e.key === "ArrowRight" && !change) {
        if (!open) props.onOpen(path, true);
        else if (all[at + 1]?.dataset.row === path) all[at + 1].focus();
      } else if (e.key === "ArrowLeft" && open) {
        all.find((one) => one.dataset.row === path)?.focus();
        props.onOpen(path, false);
      } else return;
      e.preventDefault();
    }
  };

  const FileRow = (row: { path: string; grouped: boolean }) => {
    const file = () => byPath().get(row.path);
    return (
      <Show when={file()}>
        {(found) => {
          const picks = () => props.choice.parts.get(row.path);
          const some = () => {
            const now = picks();
            return isPartial(now) ? pickedText(now) : null;
          };
          const state = () => tickState([row.path], props.choice);
          const counts = () => countsOf(found(), picks());
          const tag = () => tagFor(found(), props.choice.marks.get(row.path), props.never);
          return (
            <>
              <div
                class="commit-row"
                classList={{ grouped: row.grouped }}
                data-row={row.path}
                role="checkbox"
                tabIndex={-1}
                aria-checked={state()}
                aria-expanded={props.open.has(row.path)}
                aria-label={[row.path, some(), tag()].filter(Boolean).join(", ")}
                onClick={(e) => ((e.target as Element).closest(".commit-box") ? toggle([row.path]) : flip(row.path))}
              >
                <Box state={state()} />
                <span class="commit-name" data-tip={row.path}>
                  {fileName(row.path)}
                </span>
                <span class="commit-place">{some() ?? placeText(found(), row.grouped)}</span>
                <Show when={tag()}>
                  <span class="commit-tag">{tag()}</span>
                </Show>
                <span class="commit-counts">
                  <Show when={counts().added}>
                    <span class="commit-added">+{counts().added}</span>
                  </Show>
                  <Show when={counts().removed}>
                    <span class="commit-removed">−{counts().removed}</span>
                  </Show>
                </span>
                <svg
                  class="commit-arrow"
                  classList={{ open: props.open.has(row.path) }}
                  viewBox="0 0 16 16"
                  aria-hidden="true"
                >
                  <path d="M6 4l4 4-4 4" />
                </svg>
              </div>
              <Show when={props.open.has(row.path)}>
                <Show
                  when={picks()}
                  fallback={
                    <Show when={picks() === null || !canPick(found())}>
                      <WholeFile path={props.path} file={found()} />
                    </Show>
                  }
                >
                  {(now) => (
                    <div class="commit-parts" role="group" aria-label={`Changes in ${row.path}`}>
                      <For each={now().changes}>
                        {(change) => (
                          <ChangeRow
                            path={row.path}
                            picks={now()}
                            change={change}
                            onPick={(on) => props.onPick(row.path, change, on)}
                            onSplit={() => {
                              const index = now().changes.indexOf(change);
                              props.onSplit(row.path, change);
                              const parts = rows().filter(
                                (one) => one.dataset.row === row.path && "change" in one.dataset,
                              );
                              parts[index]?.focus();
                            }}
                          />
                        )}
                      </For>
                    </div>
                  )}
                </Show>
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
                    aria-checked={tickState(inside(), props.choice)}
                    aria-label={folder || "Project root"}
                    onClick={() => toggle(inside())}
                  >
                    <Box state={tickState(inside(), props.choice)} />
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
