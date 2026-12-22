import { invoke } from "@tauri-apps/api/core";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { createEffect, createMemo, createSignal, For, on, onCleanup, Show } from "solid-js";
import { askConfirm } from "../../ui/confirm";
import { Strip } from "../../ui/Strip";
import { openInEditor } from "../editor";
import { Markdown, SessionMenu, type MenuAction } from "../session";
import { tokensText } from "../session/context";
import { DiffView } from "../session/DiffView";
import { textDiff } from "../session/fileDiff";
import { baseName } from "../session/paths";
import { drafts } from "./drafts";
import { FileIcon, MoreIcon } from "./icons";
import {
  bodyOf,
  countTokens,
  instructionName,
  sizeChange,
  swapImport,
  whoReads,
  withoutImports,
  type CheckedImport,
  type InstructionFile,
} from "./instructions";
import { instructionStore as store } from "./instructionStore";

const CHECK_DELAY_MS = 250;

export function InstructionEditor(props: { file: InstructionFile }) {
  let more!: HTMLButtonElement;
  const path = createMemo(() => props.file.path);
  const draft = () => drafts.get(path());
  const text = () => draft()?.text ?? props.file.text;
  const onDisk = () => (store.exists(path()) ? props.file.text : null);
  const name = () => instructionName(props.file, store.files(), store.lookFrom());
  const notes = () => (props.file.kind === "memory" ? store.files().filter(({ kind }) => kind === "note") : []);
  const changedElsewhere = () => !!draft() && onDisk() !== null && draft()!.before !== onDisk();

  const [saving, setSaving] = createSignal(false);
  const [saved, setSaved] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [comparing, setComparing] = createSignal(false);
  const [menuAt, setMenuAt] = createSignal<{ x: number; y: number } | null>(null);
  const [imports, setImports] = createSignal<CheckedImport[]>([]);
  const missing = () => imports().filter(({ length }) => length === null);

  createEffect(
    on(path, () => {
      setSaved(false);
      setError(null);
      setComparing(false);
      setImports([]);
    }),
  );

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

  const write = (next: string) => {
    setSaved(false);
    drafts.write(path(), next, onDisk());
  };
  const attempt = async (work: () => Promise<unknown>) => {
    setError(null);
    try {
      await work();
      return true;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      return false;
    }
  };
  const canSave = () => !!draft() && !saving() && !changedElsewhere();
  const save = async () => {
    if (!canSave()) return;
    const at = path();
    setSaving(true);
    const worked = await attempt(() => store.save(at));
    setSaving(false);
    if (worked && at === path()) setSaved(!draft());
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key.toLowerCase() !== "s" || !e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    void save();
  };

  const remove = async () => {
    const at = path();
    const sure = await askConfirm({
      title: `Remove ${name()}?`,
      body: `${baseName(at)} goes to the Recycle Bin.`,
      action: "Remove",
      danger: true,
    });
    if (sure) await attempt(() => store.remove(at));
  };
  const openFile = async () => {
    const problem = await openInEditor({ path: path() });
    if (problem) throw new Error(`${problem.title}. ${problem.body}`);
  };
  const actions = (): MenuAction[] => [
    { label: "Open the file", run: () => void attempt(openFile) },
    { label: "Show in File Explorer", run: () => void attempt(() => revealItemInDir(path())) },
    { label: "Remove…", danger: true, run: () => void remove() },
  ];

  const footText = () => {
    if (saved()) return "Saved. New sessions get this text.";
    const now = countTokens(text());
    return `${tokensText(now)} tokens${draft() ? sizeChange(now, countTokens(draft()!.before ?? ""), tokensText) : ""}`;
  };

  return (
    <section class="config-detail" aria-label={name()} onKeyDown={onKeyDown}>
      <header>
        <span class="config-title">
          <b>{name()}</b>
          <span>
            <span class="config-mono">{path()}</span> · {onDisk() === null ? "not saved yet" : whoReads(props.file)}
          </span>
        </span>
        <Show when={onDisk() !== null}>
          <button
            type="button"
            class="config-icon-button"
            aria-label="More"
            aria-haspopup="menu"
            ref={more}
            onClick={() => {
              const box = more.getBoundingClientRect();
              setMenuAt(menuAt() ? null : { x: box.left, y: box.bottom + 4 });
            }}
          >
            <MoreIcon />
          </button>
        </Show>
        <Show when={menuAt()}>
          {(at) => (
            <SessionMenu
              label={name()}
              at={at()}
              trigger={more}
              actions={actions()}
              onClose={(refocus) => {
                setMenuAt(null);
                if (refocus) more.focus();
              }}
            />
          )}
        </Show>
      </header>

      <div class="config-strips">
        <Show when={error()}>
          {(message) => <Strip failed title="That didn't work" body={message()} onDismiss={() => setError(null)} />}
        </Show>
        <Show when={changedElsewhere()}>
          <Strip
            icon={<span class="config-needs" />}
            title="This file changed while you were writing"
            body="Your text is kept. Choose which one to go on with."
          >
            <button type="button" class="strip-button quiet" onClick={() => setComparing(!comparing())}>
              {comparing() ? "Hide" : "Compare"}
            </button>
            <button type="button" class="strip-button quiet" onClick={() => drafts.drop(path())}>
              Take theirs
            </button>
            <button type="button" class="strip-button" onClick={() => drafts.rebase(path(), props.file.text)}>
              Keep mine
            </button>
          </Strip>
          <Show when={comparing()}>
            <DiffView diff={textDiff(props.file.text, text())} />
          </Show>
        </Show>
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

      <footer class="config-foot">
        <span role="status">{footText()}</span>
        <Show when={draft()}>
          <button type="button" class="strip-button quiet" onClick={() => drafts.drop(path())}>
            {onDisk() === null ? "Throw away draft" : "Undo changes"}
          </button>
        </Show>
        <button type="button" class="strip-button primary" disabled={!canSave()} onClick={() => void save()}>
          Save <kbd>Ctrl S</kbd>
        </button>
      </footer>
    </section>
  );
}
