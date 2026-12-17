import { createResource, createSignal, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { executeCommand } from "../../core";
import { Spinner } from "../../ui/Spinner";
import "../../ui/Confirm.css";
import { commitTitle, joinMessage, splitMessage, unviewedNote, type Uncommitted } from "./commit";
import "./CommitDialog.css";

type Draft = { state: "drafting" } | { state: "drafted" } | { state: "failed"; reason: string } | { state: "own" };

export function CommitDialog(props: {
  path: string;
  unviewed: number;
  onClose(): void;
  onCommitted(sha: string): void;
}) {
  let dialog!: HTMLDivElement;
  let subjectInput!: HTMLInputElement;
  const returnTo = document.activeElement as HTMLElement | null;
  const [pending] = createResource(
    () => props.path,
    (path) => executeCommand<Uncommitted>("project.uncommittedFiles", { path }),
  );
  const [subject, setSubject] = createSignal("");
  const [details, setDetails] = createSignal("");
  const [draft, setDraft] = createSignal<Draft>({ state: "drafting" });
  const [committing, setCommitting] = createSignal(false);
  const [error, setError] = createSignal("");
  let gone = false;

  const close = () => {
    gone = true;
    props.onClose();
    returnTo?.focus();
  };

  onMount(() => {
    subjectInput.focus();
    executeCommand<string>("project.draftCommitMessage", { path: props.path }).then(
      (message) => {
        if (gone || draft().state === "own") return;
        const drafted = splitMessage(message);
        setSubject(drafted.subject);
        setDetails(drafted.details);
        setDraft({ state: "drafted" });
        subjectInput.select();
      },
      (reason) => {
        if (!gone && draft().state === "drafting") setDraft({ state: "failed", reason: String(reason) });
      },
    );
  });

  const typed = (set: (value: string) => void, value: string) => {
    if (draft().state === "drafting") setDraft({ state: "own" });
    set(value);
  };

  const files = () => pending.latest?.files.length ?? 0;
  const problem = () =>
    error() ||
    (pending.error ? String(pending.error) : "") ||
    (pending.latest && !files() ? "Everything here is already committed." : "");
  const canCommit = () => !!subject().trim() && files() > 0 && !committing();

  const commit = async () => {
    if (!canCommit()) return;
    setCommitting(true);
    setError("");
    try {
      const sha = await executeCommand<string>("project.commit", {
        path: props.path,
        message: joinMessage(subject(), details()),
      });
      gone = true;
      props.onCommitted(sha);
      returnTo?.focus();
    } catch (reason) {
      setError(String(reason));
      setCommitting(false);
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === "Enter" && e.ctrlKey) {
      e.preventDefault();
      void commit();
    } else if (e.key === "Tab") {
      const stops = [...dialog.querySelectorAll<HTMLElement>("input, textarea, button:not(:disabled)")];
      const index = stops.indexOf(document.activeElement as HTMLElement);
      const next = stops[(index + (e.shiftKey ? -1 : 1) + stops.length) % stops.length];
      e.preventDefault();
      next?.focus();
    }
  };

  const draftNote = () => {
    const shown = draft();
    if (shown.state === "drafting") return "Claude is drafting from the diff";
    if (shown.state === "drafted") return "Drafted by Claude from the diff";
    if (shown.state === "failed") return "Couldn't draft one, so write your own";
    return null;
  };

  return (
    <Portal>
      <div class="confirm-layer" onKeyDown={onKeyDown}>
        <div class="confirm-scrim" onPointerDown={close} />
        <div class="confirm commit-dialog" role="dialog" aria-modal="true" aria-labelledby="commit-title" ref={dialog}>
          <h2 id="commit-title">
            <Show when={!pending.loading || pending.latest} fallback="Commit changes">
              {commitTitle(files())}
            </Show>
          </h2>
          <div class="commit-fields">
            <label class="commit-field">
              <span class="commit-label">
                Message
                <Show when={draftNote()}>
                  {(note) => (
                    <span
                      class="commit-note"
                      data-tip={draft().state === "failed" ? (draft() as { reason: string }).reason : undefined}
                    >
                      <Show when={draft().state === "drafting"}>
                        <Spinner />
                      </Show>
                      {note()}
                    </span>
                  )}
                </Show>
              </span>
              <input
                ref={subjectInput}
                class="commit-input mono"
                value={subject()}
                placeholder={draft().state === "drafting" ? "" : "Summarize the change in one line"}
                spellcheck={false}
                onInput={(e) => typed(setSubject, e.currentTarget.value)}
              />
            </label>
            <label class="commit-field">
              <span class="commit-label">
                Details<span class="commit-note">Optional</span>
              </span>
              <textarea
                class="commit-input area"
                rows={3}
                value={details()}
                onInput={(e) => typed(setDetails, e.currentTarget.value)}
              />
            </label>
          </div>
          <Show when={problem()}>
            <p class="commit-error" role="alert">
              {problem()}
            </p>
          </Show>
          <div class="confirm-foot commit-foot">
            <span class="commit-hint">
              {pending.latest?.branch ? `Commits to ${pending.latest.branch}. Not pushed.` : "Not pushed."}
              <Show when={unviewedNote(props.unviewed)}>{(note) => <span class="commit-unviewed">{note()}</span>}</Show>
            </span>
            <button type="button" class="confirm-cancel" onClick={close}>
              Cancel
            </button>
            <button type="button" class="confirm-action" disabled={!canCommit()} onClick={() => void commit()}>
              <Show when={committing()} fallback="Commit">
                Committing
              </Show>
            </button>
          </div>
        </div>
      </div>
    </Portal>
  );
}
