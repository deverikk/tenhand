import { createEffect, For, Match, on, onCleanup, onMount, Show, Switch } from "solid-js";
import { Dynamic } from "solid-js/web";
import { events, executeCommand } from "../../core";
import { EmptyState } from "../../ui/EmptyState";
import { SelectMenu } from "../../ui/SelectMenu";
import { Strip } from "../../ui/Strip";
import { currentProject, Markdown } from "../session";
import { tokensText } from "../session/context";
import { baseName, relativePath, samePath } from "../session/paths";
import { BookIcon, FileIcon, FolderIcon, KeyIcon, LinkIcon } from "./icons";
import { bodyOf, countTokens, everySession, instructionName, whoReads, type InstructionFile } from "./instructions";
import { instructionStore as store } from "./instructionStore";
import "./Config.css";

const iconOf = (file: InstructionFile) => {
  if (file.when === "folder" && file.kind === "project") return FolderIcon;
  if (file.kind === "import") return LinkIcon;
  if (file.kind === "private") return KeyIcon;
  if (file.kind === "memory") return BookIcon;
  return FileIcon;
};

/** Reads the files again when the page opens, when a session ends and when the window comes back. */
export function keepFresh(refresh: () => Promise<void>) {
  onMount(() => {
    const again = () => void refresh();
    const ended = events.on("sidecar.event", ({ payload }) => {
      if (payload.type === "session.ended") again();
    });
    addEventListener("focus", again);
    onCleanup(() => {
      ended.dispose();
      removeEventListener("focus", again);
    });
  });
}

function LookFrom() {
  const root = currentProject.folder;
  const label = (folder: string) =>
    samePath(folder, root()) ? baseName(folder) : `${baseName(root())}\\${relativePath(folder, root())}`;
  const known = () => [root(), ...store.places()];
  const options = () =>
    [...known(), ...(known().includes(store.lookFrom()) ? [] : [store.lookFrom()])].map((folder) => ({
      value: folder,
      label: samePath(folder, root()) || store.places().includes(folder) ? label(folder) : folder,
    }));
  const choose = async () => {
    const folder = await executeCommand<string | null>("session.chooseFolder", { defaultPath: store.lookFrom() });
    if (folder) store.setLookFrom(folder);
  };

  return (
    <div class="config-look">
      <span>Look from</span>
      <SelectMenu
        below
        label="Look from"
        value={store.lookFrom()}
        text={options().find(({ value }) => value === store.lookFrom())?.label ?? ""}
        options={options()}
        action={{ label: "Another folder…", run: () => void choose() }}
        onSelect={store.setLookFrom}
      />
    </div>
  );
}

export function InstructionsPage() {
  createEffect(on(store.lookFrom, () => void store.refresh()));
  keepFresh(store.refresh);
  let list!: HTMLDivElement;

  const move = (e: KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step) return;
    const rows = [...list.querySelectorAll<HTMLElement>(".config-item")];
    const at = rows.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    e.preventDefault();
    rows[(at + step + rows.length) % rows.length]?.focus();
  };

  return (
    <div class="config-page">
      <section class="config-list" aria-label="Instruction files" ref={list} onKeyDown={move}>
        <h2>Instructions</h2>
        <Show when={currentProject.folder()}>
          <LookFrom />
        </Show>
        <For each={store.groups()}>
          {(group) => (
            <>
              <h3>
                {group.title}
                <Show when={group.rows.length > 1}>
                  <span>{tokensText(group.tokens)} tokens</span>
                </Show>
              </h3>
              <For each={group.rows}>
                {(row) => (
                  <button
                    type="button"
                    class="config-item"
                    aria-current={store.current()?.path === row.file.path ? "true" : undefined}
                    data-tip={row.file.path}
                    onClick={() => store.select(row.file.path)}
                  >
                    <Dynamic component={iconOf(row.file)} />
                    <span class="config-item-text">
                      <b>{row.name}</b>
                      <span>{row.about}</span>
                    </span>
                    <span class="config-item-size">{tokensText(row.tokens)}</span>
                  </button>
                )}
              </For>
            </>
          )}
        </For>
        <Show when={store.groups().length}>
          <p class="config-note">About {tokensText(everySession(store.groups()))} tokens in every message</p>
        </Show>
      </section>
      <Switch>
        <Match when={store.error()}>
          {(error) => (
            <section class="config-detail empty">
              <Strip failed title="Couldn't read the instructions" body={error()}>
                <button type="button" class="strip-button" onClick={() => void store.refresh()}>
                  Try again
                </button>
              </Strip>
            </section>
          )}
        </Match>
        <Match when={store.current()}>{(file) => <Detail file={file()} />}</Match>
        <Match when={store.files()}>
          <section class="config-detail empty">
            <EmptyState
              icon={<BookIcon />}
              title="No instructions yet"
              body="What Claude should always know about this project, such as how to run the tests."
            />
          </section>
        </Match>
      </Switch>
    </div>
  );
}

function Detail(props: { file: InstructionFile }) {
  const files = () => store.files() ?? [];
  const notes = () => (props.file.kind === "memory" ? files().filter(({ kind }) => kind === "note") : []);

  return (
    <section class="config-detail" aria-label={baseName(props.file.path)}>
      <header>
        <span class="config-title">
          <b>{instructionName(props.file, files(), store.lookFrom())}</b>
          <span>
            <span class="config-mono">{props.file.path}</span> · {whoReads(props.file)}
          </span>
        </span>
      </header>
      <div class="config-body">
        <Show when={bodyOf(props.file.text).trim()} fallback={<p class="config-note">This file is empty.</p>}>
          <Markdown text={bodyOf(props.file.text)} />
        </Show>
        <Show when={notes().length}>
          <div class="config-notes">
            <For each={notes()}>
              {(note) => (
                <button type="button" onClick={() => store.select(note.path)}>
                  <FileIcon />
                  <span>{instructionName(note, files(), store.lookFrom())}</span>
                  <span class="config-item-size">{tokensText(countTokens(note.text))}</span>
                </button>
              )}
            </For>
          </div>
        </Show>
      </div>
    </section>
  );
}
