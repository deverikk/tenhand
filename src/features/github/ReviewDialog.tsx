import { invoke } from "@tauri-apps/api/core";
import { createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { PostsAs } from "../session/PostsAs";
import { fileName } from "../session/review";
import { cantSubmit, editPending, pendingComments, removeSent, sendsLine, type Verdict } from "./pendingReview";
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
  const [left, setLeft] = createSignal<ReadonlySet<number>>(new Set<number>());
  const [editing, setEditing] = createSignal<number>();
  const chosen = () => pending().filter((comment) => !left().has(comment.id) && comment.body.trim());
  const choose = (id: number, on: boolean) => {
    const next = new Set(left());
    if (on) next.delete(id);
    else next.add(id);
    setLeft(next);
  };
  const blocked = () => cantSubmit(verdict(), body(), chosen().length);

  const submit = async () => {
    if (sending() || blocked()) return;
    const sent = chosen();
    setSending(true);
    setError(undefined);
    try {
      await invoke("github_submit_review", {
        repo: props.repo,
        number: props.number,
        commit: props.commit,
        verdict: verdict(),
        body: body(),
        comments: sent.map(({ path, side, line, endLine, body }) => ({ path, side, line, endLine, body })),
      });
      removeSent(props.repo, props.number, sent);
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
      <Show when={pending().length}>
        <ul class="rw-comments" aria-label="Your comments">
          <For each={pending().map((comment) => comment.id)}>
            {(id) => (
              <Show when={pending().find((comment) => comment.id === id)}>
                {(comment) => (
                  <li classList={{ off: left().has(id) }}>
                    <label>
                      <input
                        type="checkbox"
                        checked={!left().has(id)}
                        onChange={(event) => choose(id, event.currentTarget.checked)}
                      />
                      <span class="rw-place" data-tip={`${comment().path}:${comment().line}`}>
                        {fileName(comment().path)}:{comment().line}
                      </span>
                    </label>
                    <Show
                      when={editing() === id}
                      fallback={
                        <button
                          type="button"
                          class="rw-text"
                          aria-label={`Edit: ${comment().body}`}
                          onClick={() => setEditing(id)}
                        >
                          {comment().body}
                        </button>
                      }
                    >
                      <textarea
                        class="rw-input"
                        rows={4}
                        aria-label="Your comment"
                        value={comment().body}
                        ref={(field) => queueMicrotask(() => field.focus())}
                        onInput={(event) => editPending(props.repo, props.number, id, event.currentTarget.value)}
                      />
                    </Show>
                  </li>
                )}
              </Show>
            )}
          </For>
        </ul>
      </Show>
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
        <span class="rw-hint">
          {sendsLine(chosen().length)}
          <PostsAs repo={props.repo} before=" " after="." />
        </span>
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
