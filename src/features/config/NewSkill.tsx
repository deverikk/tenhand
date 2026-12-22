import { createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import "../../ui/Confirm.css";
import { currentProject, projectFor } from "../session";
import { readValue, setValue, slug } from "./skills";
import { draftSkill, skillStore as store } from "./skillStore";

export function NewSkill(props: { onClose(): void }) {
  let dialog!: HTMLDivElement;
  let need!: HTMLTextAreaElement;
  let closed = false;
  const returnTo = document.activeElement as HTMLElement | null;
  const folder = currentProject.folder();
  const [text, setText] = createSignal("");
  const [everywhere, setEverywhere] = createSignal(!folder);
  const [drafting, setDrafting] = createSignal(false);
  const [error, setError] = createSignal("");
  const places = folder
    ? [
        { name: projectFor(folder).name, everywhere: false },
        { name: "Every project", everywhere: true },
      ]
    : [];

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
      const drafted = await draftSkill(folder, about);
      if (closed) return;
      store.begin(drafted, slug(readValue(drafted, "name") ?? "") || "new-skill", everywhere());
      close();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      setDrafting(false);
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === "Enter" && e.ctrlKey) {
      e.preventDefault();
      void draftIt();
    } else if (e.key === "Tab") {
      const stops = [...dialog.querySelectorAll<HTMLElement>("textarea, input:checked, button:not(:disabled)")];
      const index = stops.indexOf(document.activeElement as HTMLElement);
      e.preventDefault();
      stops[(index + (e.shiftKey ? -1 : 1) + stops.length) % stops.length]?.focus();
    }
  };

  return (
    <Portal>
      <div class="confirm-layer" onKeyDown={onKeyDown}>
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
            <Show when={places.length}>
              <div class="config-field" role="radiogroup" aria-label="For">
                <span class="config-label">For</span>
                <div class="config-pair close">
                  <For each={places}>
                    {(place) => (
                      <label class="config-pick">
                        <input
                          type="radio"
                          name="new-skill-place"
                          checked={everywhere() === place.everywhere}
                          onChange={() => setEverywhere(place.everywhere)}
                        />
                        {place.name}
                      </label>
                    )}
                  </For>
                </div>
              </div>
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
