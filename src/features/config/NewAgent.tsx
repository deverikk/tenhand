import { createSignal, onCleanup, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { exitDialog } from "../../ui/motion";
import "../../ui/Confirm.css";
import { projectFor } from "../session";
import { configProject } from "./configProject";
import type { AgentStart } from "./agents";
import { agentStore as store } from "./agentStore";
import { trapFocus } from "./dialog";
import { PlacePick } from "./PlacePick";
import { readValue, slug } from "./skills";
import { draftFile } from "./skillStore";

export function NewAgent(props: { start: AgentStart | "described"; onClose(): void }) {
  let dialog!: HTMLDivElement;
  let need: HTMLTextAreaElement | undefined;
  let closed = false;
  const returnTo = document.activeElement as HTMLElement | null;
  const folder = configProject.folder();
  const template = props.start === "described" ? null : props.start;
  const [job, setJob] = createSignal("");
  const [everywhere, setEverywhere] = createSignal(!folder);
  const [drafting, setDrafting] = createSignal(false);
  const [error, setError] = createSignal("");

  onMount(() => (need ?? dialog.querySelector<HTMLElement>("input:checked") ?? dialog).focus());
  onCleanup(() => (closed = true));
  const close = () => {
    props.onClose();
    returnTo?.focus();
  };
  const begin = (text: string) => {
    store.begin(text, slug(readValue(text, "name") ?? "") || "new-subagent", everywhere());
    close();
  };
  const go = async () => {
    if (template) return begin(template.text);
    if (!job().trim() || drafting()) return;
    setDrafting(true);
    setError("");
    try {
      const drafted = await draftFile("agent", folder, job().trim());
      if (!closed) begin(drafted);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      setDrafting(false);
    }
  };

  return (
    <Portal>
      <div
        class="confirm-layer"
        ref={exitDialog}
        onKeyDown={(e) => {
          if (e.key === "Enter" && e.ctrlKey) {
            e.preventDefault();
            void go();
          } else trapFocus(e, dialog, close);
        }}
      >
        <div class="confirm-scrim" onPointerDown={close} />
        <div
          class="confirm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="new-agent-title"
          tabIndex={-1}
          ref={dialog}
        >
          <h2 id="new-agent-title">
            {template && template.note ? `New ${template.label.toLowerCase()}` : "New subagent"}
          </h2>
          <div class="config-dialog">
            <Show when={!template}>
              <label class="config-field">
                <span class="config-label">What job should it do?</span>
                <textarea
                  class="config-input area"
                  rows={3}
                  ref={need}
                  value={job()}
                  placeholder="Checking that new text in the app is short and plain"
                  onInput={(e) => setJob(e.currentTarget.value)}
                />
              </label>
            </Show>
            <Show when={template?.note}>
              <p class="config-add-about">{readValue(template!.text, "description")}</p>
            </Show>
            <Show
              when={folder}
              fallback={
                <Show when={template}>
                  <p class="config-note">It's for every project, and only you.</p>
                </Show>
              }
            >
              <PlacePick project={projectFor(folder).name} everywhere={everywhere()} onChange={setEverywhere} />
            </Show>
          </div>
          <Show when={error()}>
            <p class="config-dialog-error" role="alert">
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
              disabled={drafting() || (!template && !job().trim())}
              onClick={() => void go()}
            >
              {template ? "Start with it" : drafting() ? "Drafting…" : "Draft it"}
            </button>
          </div>
        </div>
      </div>
    </Portal>
  );
}
