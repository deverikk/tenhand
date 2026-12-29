import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { createSignal, onCleanup, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { executeCommand } from "../../core";
import { exitDialog } from "../../ui/motion";
import { DEFAULT_ARGS } from "./editor";
import { openWith } from "./settings";
import "../../ui/Confirm.css";
import "./ProgramDialog.css";

interface Program {
  program: string;
  args: string;
}

export function ProgramDialog(props: { start: Program | null; onUse(program: Program): void; onClose(): void }) {
  let dialog!: HTMLDivElement;
  let browse!: HTMLButtonElement;
  const returnTo = document.activeElement as HTMLElement | null;
  const [program, setProgram] = createSignal(props.start?.program ?? "");
  const [args, setArgs] = createSignal(props.start?.args ?? DEFAULT_ARGS);
  const [note, setNote] = createSignal<string | null>(null);
  onMount(() => browse.focus());
  onCleanup(() => returnTo?.focus());

  const problem = () => {
    if (!program()) return "Choose a program first";
    return args().includes("{file}") ? null : "Say where the file goes with {file}";
  };
  const pick = async () => {
    const picked = await open({ title: "Choose a program", filters: [{ name: "Programs", extensions: ["exe"] }] });
    if (typeof picked === "string") setProgram(picked);
    setNote(null);
  };
  const attempt = async () => {
    setNote(null);
    try {
      const place = await executeCommand<{ cwd: string | null } | null>("session.place");
      const path = place?.cwd ? await invoke<string | null>("sample_file", { cwd: place.cwd }) : null;
      if (!path) return setNote("Open a project with files in it to try this.");
      const failed = await openWith({ kind: "custom", program: program(), args: args() }, { path, line: 1 });
      setNote(failed ? `${failed.title}. ${failed.body}` : `Opened ${path.split("\\").at(-1)}.`);
    } catch (error) {
      setNote(String(error));
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      props.onClose();
    } else if (e.key === "Tab") {
      const stops = [...dialog.querySelectorAll<HTMLElement>("button:not(:disabled), input")];
      const index = stops.indexOf(document.activeElement as HTMLElement);
      e.preventDefault();
      stops[(index + (e.shiftKey ? -1 : 1) + stops.length) % stops.length]?.focus();
    }
  };

  return (
    <Portal>
      <div class="confirm-layer" ref={exitDialog} onKeyDown={onKeyDown}>
        <div class="confirm-scrim" onPointerDown={() => props.onClose()} />
        <form
          class="confirm program-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="program-title"
          ref={(el) => (dialog = el as unknown as HTMLDivElement)}
          onSubmit={(e) => {
            e.preventDefault();
            if (!problem()) props.onUse({ program: program(), args: args().trim() });
          }}
        >
          <h2 id="program-title">Use another program</h2>
          <div class="program-field">
            <label for="program-path">Program</label>
            <div class="program-path">
              <input
                id="program-path"
                class="program-input"
                readOnly
                value={program()}
                placeholder="No program chosen"
              />
              <button type="button" class="program-browse" ref={browse} onClick={() => void pick()}>
                Browse…
              </button>
            </div>
          </div>
          <div class="program-field">
            <label for="program-args">What to pass it</label>
            <input
              id="program-args"
              class="program-input"
              value={args()}
              spellcheck={false}
              aria-describedby="program-help"
              onInput={(e) => setArgs(e.currentTarget.value)}
            />
            <span id="program-help" class="program-help">
              {"{file} and {line} are filled in for you. Use {file} alone if the program can't jump to a line."}
            </span>
          </div>
          <Show when={note()}>
            <p class="program-note" role="status">
              {note()}
            </p>
          </Show>
          <div class="confirm-foot">
            <button type="button" class="program-try" disabled={!!problem()} onClick={() => void attempt()}>
              Try it
            </button>
            <button type="button" class="confirm-cancel" onClick={() => props.onClose()}>
              Cancel
            </button>
            <button type="submit" class="confirm-action" disabled={!!problem()} data-tip={problem() ?? undefined}>
              Use this program
            </button>
          </div>
        </form>
      </div>
    </Portal>
  );
}
