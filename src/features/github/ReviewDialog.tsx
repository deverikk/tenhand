import { invoke } from "@tauri-apps/api/core";
import { createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { cantSubmit, clearPending, pendingComments, sendsLine, type Verdict } from "./pendingReview";
import "./ReviewDialog.css";

const VERDICTS: { id: Verdict; label: string; note: string }[] = [
  { id: "comment", label: "Comment", note: "Feedback, no verdict" },
  { id: "approve", label: "Approve", note: "Okay to merge once checks pass" },
  { id: "request", label: "Request changes", note: "Blocks merging until re-reviewed" },
];

const explain = (error: unknown) =>
  typeof error === "object" && error && "message" in error ? String(error.message) : String(error);

/** Your verdict on someone else's pull request, sent with the line comments waiting in Files. */
export function ReviewDialog(props: {
  repo: string;
  number: number;
  author: string | null;
  commit: string;
  onClose(): void;
  onSubmitted(): void;
}) {
  let box!: HTMLDivElement;
  let input!: HTMLTextAreaElement;
  const [body, setBody] = createSignal("");
  const [verdict, setVerdict] = createSignal<Verdict>("comment");
  const [sending, setSending] = createSignal(false);
  const [error, setError] = createSignal<string>();
  const pending = () => pendingComments(props.repo, props.number);
  const blocked = () => cantSubmit(verdict(), body(), pending().length);

  const submit = async () => {
    if (sending() || blocked()) return;
    setSending(true);
    setError(undefined);
    try {
      await invoke("github_submit_review", {
        repo: props.repo,
        number: props.number,
        commit: props.commit,
        verdict: verdict(),
        body: body(),
        comments: pending().map(({ path, side, line, endLine, body }) => ({ path, side, line, endLine, body })),
      });
      clearPending(props.repo, props.number);
      props.onSubmitted();
    } catch (reason) {
      setError(explain(reason));
    } finally {
      setSending(false);
    }
  };

  onMount(() => {
    input.focus();
    const outside = (event: PointerEvent) => {
      if (!box.parentElement?.contains(event.target as Node)) props.onClose();
    };
    addEventListener("pointerdown", outside, true);
    onCleanup(() => removeEventListener("pointerdown", outside, true));
  });

  return (
    <div
      ref={box}
      class="rw-dialog"
      role="dialog"
      aria-label="Submit your review"
      onKeyDown={(event) => {
        if (event.key === "Escape") props.onClose();
        if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
          event.preventDefault();
          void submit();
        }
      }}
    >
      <h3>
        Review #{props.number}
        <Show when={props.author}> by {props.author}</Show>
      </h3>
      <textarea
        ref={input}
        class="rw-input"
        rows={3}
        placeholder="Leave a summary"
        aria-label="Review summary"
        value={body()}
        onInput={(event) => setBody(event.currentTarget.value)}
      />
      <div class="rw-options" role="radiogroup" aria-label="Verdict">
        <For each={VERDICTS}>
          {(option) => (
            <button
              type="button"
              role="radio"
              aria-checked={verdict() === option.id}
              class="rw-option"
              classList={{ on: verdict() === option.id }}
              onClick={() => setVerdict(option.id)}
            >
              <span class="rw-radio" aria-hidden="true" />
              <span>
                <b>{option.label}</b>
                <span>{option.note}</span>
              </span>
            </button>
          )}
        </For>
      </div>
      <Show when={error()}>
        {(message) => (
          <p class="rw-error" role="alert">
            {message()}
          </p>
        )}
      </Show>
      <div class="rw-foot">
        <span class="rw-hint">{sendsLine(pending().length)}</span>
        <button
          type="button"
          class="pr-button primary"
          disabled={sending() || !!blocked()}
          data-tip={blocked() ?? "Ctrl+Enter"}
          onClick={() => void submit()}
        >
          {sending() ? "Submitting…" : "Submit review"}
        </button>
      </div>
    </div>
  );
}
