import { createSignal, onCleanup, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { exitDialog } from "../../ui/motion";
import "../../ui/Confirm.css";
import { projectFor } from "../session";
import { configProject } from "./configProject";
import { trapFocus } from "./dialog";
import { PlacePick } from "./PlacePick";
import { readValue, setValue, slug } from "./skills";
import { draftFile, skillStore as store } from "./skillStore";

export function NewSkill(props: { onClose(): void }) {
  let dialog!: HTMLDivElement;
  let need!: HTMLTextAreaElement;
  let closed = false;
  const returnTo = document.activeElement as HTMLElement | null;
  const folder = configProject.folder();
  const [text, setText] = createSignal("");
  const [everywhere, setEverywhere] = createSignal(!folder);
  const [drafting, setDrafting] = createSignal(false);
  const [error, setError] = createSignal("");

  onMount(() => need.focus());
  onCleanup(() => (closed = true));
  const close = () => {
    props.onClose();
    returnTo?.focus();
  };

  const startEmpty = () => {
    const about = text().trim();
    const name = slug(about.split(/\s+/).slice(0, 3).join(" ")) || "new-skill";
    const start = `---\nname: ${name}\n---\n\n`;
    store.begin(about ? setValue(start, "description", about) : start, name, everywhere());
    close();
  };
  const draftIt = async () => {
    const about = text().trim();
    if (!about || drafting()) return;
    setDrafting(true);
    setError("");
    try {
      const drafted = await draftFile("skill", folder, about);
      if (closed) return;
      store.begin(drafted, slug(readValue(drafted, "name") ?? "") || "new-skill", everywhere());
      close();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      setDrafting(false);
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Enter" && e.ctrlKey) {
      e.preventDefault();
      void draftIt();
    } else trapFocus(e, dialog, close);
  };

  return (
    <Portal>
      <div class="confirm-layer" ref={exitDialog} onKeyDown={onKeyDown}>
        <div class="confirm-scrim" onPointerDown={close} />
        <div class="confirm" role="dialog" aria-modal="true" aria-labelledby="new-skill-title" ref={dialog}>
          <h2 id="new-skill-title">New skill</h2>
          <div class="config-dialog">
            <label class="config-field">
              <span class="config-label">What should it help with?</span>
              <textarea
                class="config-input area"
                rows={3}
                ref={need}
                value={text()}
                placeholder="Writing release notes from the pull requests we merged"
                onInput={(e) => setText(e.currentTarget.value)}
              />
            </label>
            <Show when={folder}>
              <PlacePick project={projectFor(folder).name} everywhere={everywhere()} onChange={setEverywhere} />
            </Show>
          </div>
          <Show when={error()}>
            <p class="config-dialog-error" role="alert">
              {error()}
            </p>
          </Show>
          <div class="confirm-foot">
            <button type="button" class="confirm-cancel" disabled={drafting()} onClick={startEmpty}>
              Start empty
            </button>
            <button
              type="button"
              class="confirm-action"
              disabled={!text().trim() || drafting()}
              onClick={() => void draftIt()}
            >
              {drafting() ? "Drafting…" : "Draft it"}
            </button>
          </div>
        </div>
      </div>
    </Portal>
  );
}
