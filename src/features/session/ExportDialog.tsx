import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { createMemo, createSignal, onCleanup, onMount, Show, untrack, type JSX } from "solid-js";
import { Segmented } from "../../ui/Segmented";
import { Spinner } from "../../ui/Spinner";
import { exitDialog } from "../../ui/motion";
import { countSteps, filesSize, hasThinking, type LoadedFiles } from "./exportBlocks";
import {
  countKeys,
  exporting,
  loadFiles,
  saveExport,
  setExporting,
  turnsToExport,
  writeExport,
  type ExportChoice,
  type Exported,
  type Exporting,
} from "./exporting";
import type { Turn } from "./messages";
import { baseName } from "./paths";
import { formatSize } from "./worktrees";
import "../../ui/Confirm.css";
import "./ExportDialog.css";

const SHOWN_FOR = 10_000;
/** Shorter waits go by without a word. */
const QUIET_FOR = 1000;

function Check(props: {
  label: string;
  note?: JSX.Element;
  checked: boolean;
  disabled?: boolean;
  onChange(on: boolean): void;
}) {
  return (
    <label class="export-check" classList={{ off: props.disabled }}>
      <input
        type="checkbox"
        checked={props.checked && !props.disabled}
        disabled={props.disabled}
        onChange={(e) => props.onChange(e.currentTarget.checked)}
      />
      <span>{props.label}</span>
      <span class="export-note">{props.note}</span>
    </label>
  );
}

function Dialog(props: { of: Exporting; onDone(exported: Exported): void }) {
  let dialog!: HTMLDivElement;
  const returnTo = document.activeElement as HTMLElement | null;
  const [turns, setTurns] = createSignal<Turn[] | null>(null);
  const [loaded, setLoaded] = createSignal<LoadedFiles | null>(null);
  const [progress, setProgress] = createSignal({ done: 0, total: 0 });
  const [choice, setChoice] = createSignal<ExportChoice>({
    format: "html",
    steps: true,
    thinking: false,
    files: true,
    hideKeys: true,
  });
  const [problem, setProblem] = createSignal<string | null>(null);
  const [failedOnce, setFailedOnce] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const [slow, setSlow] = createSignal(false);
  let closed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const set = (part: Partial<ExportChoice>) => setChoice((now) => ({ ...now, ...part }));
  const close = () => {
    closed = true;
    setExporting(null);
  };

  const files = (async () => {
    const all = await turnsToExport(props.of.sessionId);
    setTurns(all);
    const read = await loadFiles(
      all,
      (done, total) => setProgress({ done, total }),
      () => closed,
    );
    setLoaded(read);
    return read;
  })();
  files.catch((error: unknown) => setProblem(`Couldn't read this session: ${String(error)}`));

  onMount(() => dialog.querySelector<HTMLElement>(".confirm-action")?.focus());
  onCleanup(() => {
    closed = true;
    clearTimeout(timer);
    if (returnTo?.isConnected) returnTo.focus();
  });

  // A session that goes on would have it all counted again with each word.
  const counts = createMemo(() => {
    const all = turns();
    const read = loaded() ?? new Map();
    const { steps, thinking, files } = choice();
    if (!all) return null;
    return untrack(() => ({
      steps: countSteps(all),
      thinking: hasThinking(all),
      size: filesSize(all, read),
      keys: countKeys(all, { steps, thinking, files }, read),
    }));
  });

  const save = async () => {
    if (busy()) return;
    setBusy(true);
    setProblem(null);
    timer = setTimeout(() => setSlow(true), QUIET_FOR);
    try {
      const all = await turnsToExport(props.of.sessionId);
      const read = choice().files ? await files : new Map();
      if (closed) return;
      const text = await writeExport(all, props.of.title, choice(), read);
      clearTimeout(timer);
      setSlow(false);
      if (closed) return;
      const exported = await saveExport(props.of.title, choice().format, text);
      if (exported) {
        props.onDone(exported);
        close();
      }
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
      setFailedOnce(true);
    } finally {
      clearTimeout(timer);
      setSlow(false);
      setBusy(false);
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (e.key === "Tab") {
      const stops = [...dialog.querySelectorAll<HTMLElement>("button, input")].filter(
        (stop) => !(stop as HTMLButtonElement).disabled && stop.tabIndex >= 0,
      );
      const index = stops.indexOf(document.activeElement as HTMLElement);
      e.preventDefault();
      stops[(index + (e.shiftKey ? -1 : 1) + stops.length) % stops.length]?.focus();
    }
  };

  return (
    <div class="confirm-layer" ref={exitDialog} onKeyDown={onKeyDown}>
      <div class="confirm-scrim" onPointerDown={close} />
      <div class="confirm" role="dialog" aria-modal="true" aria-labelledby="export-title" ref={dialog}>
        <h2 id="export-title">Export this session</h2>
        <Show
          when={!slow()}
          fallback={
            <div class="export-progress" role="status">
              <Show when={choice().files && !loaded()} fallback={<span>Writing the file</span>}>
                <span>
                  Adding pictures, {progress().done} of {progress().total}
                </span>
              </Show>
              <progress
                aria-label="Progress"
                value={loaded() || !progress().total ? undefined : progress().done / progress().total}
              />
            </div>
          }
        >
          <div class="export-format">
            <span>Save as</span>
            <Segmented
              label="Save as"
              value={choice().format}
              options={[
                { value: "html", label: "Web page" },
                { value: "md", label: "Markdown" },
              ]}
              onChange={(format) => set({ format })}
            />
          </div>
          <div class="export-checks">
            <Check
              label="Steps Claude took"
              note={counts()?.steps}
              checked={choice().steps}
              disabled={counts()?.steps === 0}
              onChange={(steps) => set({ steps })}
            />
            <Check
              label="Thinking"
              note={counts()?.thinking === false ? "None" : undefined}
              checked={choice().thinking}
              disabled={counts()?.thinking === false}
              onChange={(thinking) => set({ thinking })}
            />
            <Check
              label="Pictures and pasted text"
              note={
                <Show when={loaded()} fallback={<Spinner />}>
                  {counts()?.size ? formatSize(counts()!.size) : "None"}
                </Show>
              }
              checked={choice().files}
              disabled={!!loaded() && counts()?.size === 0}
              onChange={(files) => set({ files })}
            />
            <Check
              label="Hide passwords and keys"
              note={counts() && (counts()!.keys ? `${counts()!.keys} found` : "None found")}
              checked={choice().hideKeys}
              onChange={(hideKeys) => set({ hideKeys })}
            />
          </div>
          <p>
            Contains paths and text from this project. Check it before you share it.
            <Show when={choice().files && counts()?.size}> Keys inside pictures aren't hidden.</Show>
          </p>
        </Show>
        <Show when={turns()?.length === 0}>
          <p>There is nothing in this session yet.</p>
        </Show>
        <Show when={problem()}>
          {(text) => (
            <p class="export-problem" role="alert">
              {text()}
            </p>
          )}
        </Show>
        <div class="confirm-foot">
          <button type="button" class="confirm-cancel" onClick={close}>
            Cancel
          </button>
          <button
            type="button"
            class="confirm-action"
            disabled={busy() || !turns()?.length}
            onClick={() => void save()}
          >
            {failedOnce() ? "Save somewhere else…" : "Export…"}
          </button>
        </div>
      </div>
    </div>
  );
}

export function ExportDialog() {
  const [done, setDone] = createSignal<Exported | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const leave = () => {
    clearTimeout(timer);
    timer = setTimeout(() => setDone(null), SHOWN_FOR);
  };
  onCleanup(() => clearTimeout(timer));
  const reveal = async (path: string) => {
    setDone(null);
    await revealItemInDir(path).catch((error) => console.error("[session] could not show an exported file", error));
  };
  return (
    <>
      <Show when={exporting()} keyed>
        {(of) => (
          <Dialog
            of={of}
            onDone={(exported) => {
              setDone(exported);
              leave();
            }}
          />
        )}
      </Show>
      <Show when={done()}>
        {(exported) => (
          <div class="exported" role="status" onPointerEnter={() => clearTimeout(timer)} onPointerLeave={leave}>
            <span class="exported-text">
              <b>Session exported</b>
              <span>
                {baseName(exported().path)} · {formatSize(exported().size)}
              </span>
            </span>
            <button type="button" onClick={() => void reveal(exported().path)}>
              Show in File Explorer
            </button>
          </div>
        )}
      </Show>
    </>
  );
}
