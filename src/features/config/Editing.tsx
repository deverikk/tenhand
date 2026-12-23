import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { createEffect, createSignal, on, Show } from "solid-js";
import { Strip } from "../../ui/Strip";
import { openInEditor } from "../editor";
import { SessionMenu, type MenuAction } from "../session";
import { tokensText } from "../session/context";
import { DiffView } from "../session/DiffView";
import { textDiff } from "../session/fileDiff";
import { drafts } from "./drafts";
import { MoreIcon } from "./icons";
import { countTokens, sizeChange } from "./instructions";

export type Editing = ReturnType<typeof createEditing>;

/** One file being edited: its unsaved text, saving it, and what gets in the way. */
export function createEditing(file: {
  path(): string;
  /** Null when it isn't on disk yet. */
  onDisk(): string | null;
  save(path: string): Promise<void>;
  /** Why it can't be saved as it is. */
  problem?(): string | null;
}) {
  const { path, onDisk } = file;
  const draft = () => drafts.get(path());
  const text = () => draft()?.text ?? onDisk() ?? "";
  const changedElsewhere = () => !!draft() && onDisk() !== null && draft()!.before !== onDisk();
  const [saving, setSaving] = createSignal(false);
  const [saved, setSaved] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);

  createEffect(
    on(path, () => {
      setSaved(false);
      setError(null);
    }),
  );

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
  const canSave = () => !!draft() && !saving() && !changedElsewhere() && !file.problem?.();
  const save = async () => {
    if (!canSave()) return;
    const at = path();
    setSaving(true);
    const worked = await attempt(() => file.save(at));
    setSaving(false);
    if (worked && at === path()) setSaved(!draft());
  };

  return {
    path,
    onDisk,
    draft,
    text,
    changedElsewhere,
    saved,
    error,
    attempt,
    canSave,
    save,
    dismissError: () => setError(null),
    write(next: string) {
      setSaved(false);
      drafts.write(path(), next, onDisk());
    },
    onKeyDown(e: KeyboardEvent) {
      if (e.key.toLowerCase() !== "s" || !e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      void save();
    },
  };
}

export async function openFile(path: string) {
  const problem = await openInEditor({ path });
  if (problem) throw new Error(`${problem.title}. ${problem.body}`);
}

export const fileActions = (editing: Editing, remove: () => void): MenuAction[] => [
  { label: "Open the file", run: () => void editing.attempt(() => openFile(editing.path())) },
  { label: "Show in File Explorer", run: () => void editing.attempt(() => revealItemInDir(editing.path())) },
  { label: "Remove…", danger: true, run: remove },
];

export function MoreMenu(props: { label: string; actions: MenuAction[] }) {
  let button!: HTMLButtonElement;
  const [at, setAt] = createSignal<{ x: number; y: number } | null>(null);
  return (
    <>
      <button
        type="button"
        class="config-icon-button"
        aria-label="More"
        aria-haspopup="menu"
        ref={button}
        onClick={() => {
          const box = button.getBoundingClientRect();
          setAt(at() ? null : { x: box.left, y: box.bottom + 4 });
        }}
      >
        <MoreIcon />
      </button>
      <Show when={at()}>
        {(place) => (
          <SessionMenu
            label={props.label}
            at={place()}
            trigger={button}
            actions={props.actions}
            onClose={(refocus) => {
              setAt(null);
              if (refocus) button.focus();
            }}
          />
        )}
      </Show>
    </>
  );
}

export function EditingStrips(props: { editing: Editing }) {
  const [comparing, setComparing] = createSignal(false);
  createEffect(on(props.editing.path, () => setComparing(false)));
  const theirs = () => props.editing.onDisk() ?? "";

  return (
    <>
      <Show when={props.editing.error()}>
        {(message) => <Strip failed title="That didn't work" body={message()} onDismiss={props.editing.dismissError} />}
      </Show>
      <Show when={props.editing.changedElsewhere()}>
        <Strip
          icon={<span class="config-needs" />}
          title="This file changed while you were writing"
          body="Your text is kept. Choose which one to go on with."
        >
          <button type="button" class="strip-button quiet" onClick={() => setComparing(!comparing())}>
            {comparing() ? "Hide" : "Compare"}
          </button>
          <button type="button" class="strip-button quiet" onClick={() => drafts.drop(props.editing.path())}>
            Take theirs
          </button>
          <button type="button" class="strip-button" onClick={() => drafts.rebase(props.editing.path(), theirs())}>
            Keep mine
          </button>
        </Strip>
        <Show when={comparing()}>
          <DiffView diff={textDiff(theirs(), props.editing.text())} />
        </Show>
      </Show>
    </>
  );
}

export function EditingFoot(props: { editing: Editing; status?: string }) {
  const status = () => {
    if (props.status) return props.status;
    if (props.editing.saved()) return "Saved. New sessions get this text.";
    const now = countTokens(props.editing.text());
    const draft = props.editing.draft();
    return `${tokensText(now)} tokens${draft ? sizeChange(now, countTokens(draft.before ?? ""), tokensText) : ""}`;
  };
  return (
    <footer class="config-foot">
      <span role="status">{status()}</span>
      <Show when={props.editing.draft()}>
        <button type="button" class="strip-button quiet" onClick={() => drafts.drop(props.editing.path())}>
          {props.editing.onDisk() === null ? "Throw away draft" : "Undo changes"}
        </button>
      </Show>
      <button
        type="button"
        class="strip-button primary"
        disabled={!props.editing.canSave()}
        onClick={() => void props.editing.save()}
      >
        Save <kbd>Ctrl S</kbd>
      </button>
    </footer>
  );
}
