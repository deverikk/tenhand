import { createSignal, onMount, Show, type JSX } from "solid-js";
import { Spinner } from "../../ui/Spinner";
import { lineLabel, STATUS_LABEL, type CommentTarget, type ReviewComment } from "./comments";
import { SessionMenu } from "./SessionMenu";
import "./ReviewComments.css";

export interface CommentActions {
  add(target: CommentTarget, body: string): Promise<void>;
  edit(comment: ReviewComment, body: string): Promise<void>;
  remove(comment: ReviewComment): Promise<void>;
  cancelDraft(): void;
}

const CheckIcon = () => (
  <svg class="comment-check" viewBox="0 0 16 16" aria-hidden="true">
    <path d="M3.5 8.5l3 3 6-7" />
  </svg>
);

export const MoreIcon = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d="M3.5 8h.01M8 8h.01M12.5 8h.01" />
  </svg>
);

export function CommentComposer(props: {
  initial?: string;
  action: string;
  placeholder?: string;
  hint?: JSX.Element;
  onSave(body: string): Promise<void>;
  onCancel(): void;
}) {
  let input!: HTMLTextAreaElement;
  const [body, setBody] = createSignal(props.initial ?? "");
  const [saving, setSaving] = createSignal(false);
  const [error, setError] = createSignal("");

  onMount(() => {
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  });

  const save = async () => {
    if (!body().trim() || saving()) return;
    setSaving(true);
    setError("");
    try {
      await props.onSave(body());
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      setSaving(false);
    }
  };

  return (
    <div class="comment-composer">
      <textarea
        ref={input}
        class="comment-input"
        aria-label="Comment"
        placeholder={props.placeholder ?? "Leave a note for the agent"}
        rows={2}
        value={body()}
        onInput={(e) => {
          setBody(e.currentTarget.value);
          e.currentTarget.style.height = "auto";
          e.currentTarget.style.height = `${e.currentTarget.scrollHeight}px`;
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && e.ctrlKey) {
            e.preventDefault();
            void save();
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            props.onCancel();
          }
        }}
      />
      <Show when={error()}>
        <p class="comment-error" role="alert">
          {error()}
        </p>
      </Show>
      <div class="comment-foot">
        <span class="comment-hint">
          {props.hint ?? `Ctrl+Enter ${props.initial === undefined ? "adds it" : "saves"} · Esc cancels`}
        </span>
        <button type="button" class="comment-button quiet" onClick={() => props.onCancel()}>
          Cancel
        </button>
        <button type="button" class="comment-button" disabled={!body().trim() || saving()} onClick={() => void save()}>
          {props.action}
        </button>
      </div>
    </div>
  );
}

export function CommentCard(props: { comment: ReviewComment; actions: CommentActions }) {
  let more!: HTMLButtonElement;
  const [editing, setEditing] = createSignal(false);
  const [menuAt, setMenuAt] = createSignal<{ x: number; y: number } | null>(null);
  const [unfolded, setUnfolded] = createSignal(false);
  const pending = () => props.comment.status === "pending";
  const addressed = () => props.comment.status === "addressed";
  const reply = () => props.comment.reply?.trim() || null;
  const menuActions = () =>
    pending()
      ? [
          { label: "Edit", run: () => setEditing(true) },
          { label: "Delete", danger: true, run: () => void props.actions.remove(props.comment) },
        ]
      : [
          { label: "Fold", run: () => setUnfolded(false) },
          { label: "Delete", danger: true, run: () => void props.actions.remove(props.comment) },
        ];

  const openMenu = () => {
    const box = more.getBoundingClientRect();
    setMenuAt(menuAt() ? null : { x: box.right - 160, y: box.bottom + 4 });
  };

  return (
    <Show
      when={!addressed() || unfolded()}
      fallback={
        <button type="button" class="comment-folded" aria-expanded="false" onClick={() => setUnfolded(true)}>
          <CheckIcon />
          <b>Addressed</b>
          <span class="comment-folded-text">{reply() ?? props.comment.body}</span>
          <span class="comment-folded-line">{lineLabel(props.comment.line, props.comment.endLine)}</span>
        </button>
      }
    >
      <Show
        when={!editing()}
        fallback={
          <CommentComposer
            initial={props.comment.body}
            action="Save"
            onSave={async (body) => {
              await props.actions.edit(props.comment, body);
              setEditing(false);
            }}
            onCancel={() => setEditing(false)}
          />
        }
      >
        <article class="comment-card">
          <header class="comment-head">
            <span class="comment-avatar" aria-hidden="true">
              Y
            </span>
            <b>You</b>
            <span>{lineLabel(props.comment.line, props.comment.endLine)}</span>
            <span class="comment-gap" />
            <Show when={!(addressed() && reply())}>
              <span class="comment-tag" classList={{ [props.comment.status]: true }}>
                <Show when={props.comment.status === "sent"}>
                  <Spinner />
                </Show>
                <Show when={addressed()}>
                  <CheckIcon />
                </Show>
                {STATUS_LABEL[props.comment.status]}
              </span>
            </Show>
            <Show when={props.comment.status !== "sent"}>
              <button
                type="button"
                class="comment-more"
                ref={more}
                aria-label="Comment actions"
                aria-haspopup="menu"
                aria-expanded={Boolean(menuAt())}
                onClick={openMenu}
              >
                <MoreIcon />
              </button>
            </Show>
          </header>
          <p class="comment-body">{props.comment.body}</p>
        </article>
        <Show when={addressed() && reply()}>
          {(text) => (
            <article class="comment-card">
              <header class="comment-head">
                <span class="comment-avatar agent" aria-hidden="true">
                  C
                </span>
                <b>Claude</b>
                <span class="comment-gap" />
                <span class="comment-tag addressed">
                  <CheckIcon />
                  Addressed
                </span>
              </header>
              <p class="comment-body muted">{text()}</p>
            </article>
          )}
        </Show>
        <Show when={menuAt()}>
          {(at) => (
            <SessionMenu
              label="Comment"
              at={at()}
              trigger={more}
              actions={menuActions()}
              onClose={(refocus) => {
                setMenuAt(null);
                if (refocus) more.focus();
              }}
            />
          )}
        </Show>
      </Show>
    </Show>
  );
}
