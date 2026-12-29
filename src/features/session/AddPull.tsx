import { invoke } from "@tauri-apps/api/core";
import { createSignal, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { exitDialog } from "../../ui/motion";
import "../../ui/Confirm.css";
import type { SessionSummary } from "./history";
import { parsePull } from "./pullMarks";
import { sessionPulls } from "./sessionPulls";
import "./AddPull.css";

/** For a pull request Tenhand couldn't tell belongs to a session. */
export function AddPull(props: { session: SessionSummary; onClose(): void }) {
  let input!: HTMLInputElement;
  const returnTo = document.activeElement as HTMLElement | null;
  const [text, setText] = createSignal("");
  const [error, setError] = createSignal("");
  const [saving, setSaving] = createSignal(false);
  const folder = () => props.session.folder ?? "";

  onMount(() => input.focus());
  const close = () => {
    props.onClose();
    returnTo?.focus();
  };

  const add = async () => {
    if (!text().trim() || saving()) return;
    setSaving(true);
    setError("");
    try {
      const here = folder() ? await invoke<string | null>("github_repo", { path: folder() }).catch(() => null) : null;
      const pull = parsePull(text(), here);
      if (!pull) return void setError(here ? "Paste a link, or type a number like 154." : "Paste a link to it.");
      await sessionPulls.link(folder(), { sessionId: props.session.id, ...pull }, "added");
      const found = sessionPulls.of(props.session.id).some((each) => each.number === pull.number && each.mark);
      if (!found && !sessionPulls.unreachable()) {
        await sessionPulls.link(folder(), { sessionId: props.session.id, ...pull }, "removed");
        return void setError(`${pull.repo} has no pull request ${pull.number} you can see.`);
      }
      close();
    } catch (reason) {
      setError(String(reason));
    } finally {
      setSaving(false);
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") close();
    else if (e.key === "Enter" && e.target === input) void add();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <Portal>
      <div class="confirm-layer" ref={exitDialog} onKeyDown={onKeyDown}>
        <div class="confirm-scrim" onPointerDown={close} />
        <div class="confirm" role="dialog" aria-modal="true" aria-labelledby="add-pull-title">
          <h2 id="add-pull-title">Add a pull request</h2>
          <input
            ref={input}
            class="add-pull-input"
            aria-label="Link or number"
            placeholder="Link or number"
            value={text()}
            onInput={(e) => setText(e.currentTarget.value)}
          />
          <Show when={error()}>
            <p class="add-pull-error" role="alert">
              {error()}
            </p>
          </Show>
          <div class="confirm-foot">
            <button type="button" class="confirm-cancel" onClick={close}>
              Cancel
            </button>
            <button
              type="button"
              class="confirm-action"
              disabled={!text().trim() || saving()}
              onClick={() => void add()}
            >
              {saving() ? "Adding…" : "Add"}
            </button>
          </div>
        </div>
      </div>
    </Portal>
  );
}
