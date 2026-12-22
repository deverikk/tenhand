import { invoke } from "@tauri-apps/api/core";
import { createEffect, createMemo, createSignal, For, on, onCleanup, Show } from "solid-js";
import { askConfirm } from "../../ui/confirm";
import { Strip } from "../../ui/Strip";
import { Markdown } from "../session";
import { tokensText } from "../session/context";
import { baseName } from "../session/paths";
import { createEditing, EditingFoot, EditingStrips, fileActions, MoreMenu } from "./Editing";
import { FileIcon } from "./icons";
import {
  bodyOf,
  countTokens,
  instructionName,
  swapImport,
  whoReads,
  withoutImports,
  type CheckedImport,
  type InstructionFile,
} from "./instructions";
import { instructionStore as store } from "./instructionStore";

const CHECK_DELAY_MS = 250;

export function InstructionEditor(props: { file: InstructionFile }) {
  const path = createMemo(() => props.file.path);
  const onDisk = () => (store.exists(path()) ? props.file.text : null);
  const name = () => instructionName(props.file, store.files(), store.lookFrom());
  const notes = () => (props.file.kind === "memory" ? store.files().filter(({ kind }) => kind === "note") : []);
  const editing = createEditing({ path, onDisk, save: store.save });
  const { text, write } = editing;
  const [imports, setImports] = createSignal<CheckedImport[]>([]);
  const missing = () => imports().filter(({ length }) => length === null);

  createEffect(on(path, () => setImports([])));

  createEffect(() => {
    const [from, written] = [path(), text()];
    let stale = false;
    const timer = setTimeout(() => {
      invoke<CheckedImport[]>("check_imports", { path: from, text: written })
        .then((found) => !stale && setImports(found))
        .catch((reason) => console.error("[config] could not check the files it pulls in", reason));
    }, CHECK_DELAY_MS);
    onCleanup(() => {
      stale = true;
      clearTimeout(timer);
    });
  });

  const remove = async () => {
    const at = path();
    const sure = await askConfirm({
      title: `Remove ${name()}?`,
      body: `${baseName(at)} goes to the Recycle Bin.`,
      action: "Remove",
      danger: true,
    });
    if (sure) await editing.attempt(() => store.remove(at));
  };

  return (
    <section class="config-detail" aria-label={name()} onKeyDown={editing.onKeyDown}>
      <header>
        <span class="config-title">
          <b>{name()}</b>
          <span>
            <span class="config-mono">{path()}</span> · {onDisk() === null ? "not saved yet" : whoReads(props.file)}
          </span>
        </span>
        <Show when={onDisk() !== null}>
          <MoreMenu label={name()} actions={fileActions(editing, () => void remove())} />
        </Show>
      </header>

      <div class="config-strips">
        <EditingStrips editing={editing} />
        <For each={missing()}>
          {(gone) => (
            <Strip
              failed
              title={`${gone.written} isn't there`}
              body={gone.suggestion ? `Did you mean ${gone.suggestion}?` : "Claude skips it."}
            >
              <Show when={gone.suggestion}>
                {(name) => (
                  <button
                    type="button"
                    class="strip-button"
                    onClick={() => write(swapImport(text(), gone.written, name()))}
                  >
                    Use that
                  </button>
                )}
              </Show>
            </Strip>
          )}
        </For>
      </div>

      <div class="config-body split">
        <textarea
          class="config-text"
          aria-label={`Text of ${baseName(path())}`}
          spellcheck={false}
          value={text()}
          onInput={(e) => write(e.currentTarget.value)}
        />
        <div class="config-preview">
          <Show
            when={withoutImports(bodyOf(text())).trim()}
            fallback={<p class="config-note">Nothing to preview yet.</p>}
          >
            {(body) => <Markdown text={body()} />}
          </Show>
          <div class="config-imports">
            <For each={imports().filter(({ length }) => length !== null)}>
              {(file) => (
                <button type="button" data-tip={file.path} onClick={() => store.select(file.path)}>
                  <FileIcon />
                  {file.written}
                  <span>{tokensText(Math.ceil(file.length! / 4))}</span>
                </button>
              )}
            </For>
          </div>
          <Show when={notes().length}>
            <div class="config-notes">
              <For each={notes()}>
                {(note) => (
                  <button type="button" onClick={() => store.select(note.path)}>
                    <FileIcon />
                    <span>{instructionName(note, store.files(), store.lookFrom())}</span>
                    <span class="config-item-size">{tokensText(countTokens(note.text))}</span>
                  </button>
                )}
              </For>
            </div>
          </Show>
        </div>
      </div>

      <EditingFoot editing={editing} />
    </section>
  );
}
