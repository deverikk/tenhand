import { createSignal, For, Show, type JSX } from "solid-js";
import { lineLabel } from "../session/comments";
import { Markdown } from "../session/Markdown";
import { PostsAs } from "../session/PostsAs";
import { CommentComposer } from "../session/ReviewComments";
import { CheckMarkIcon } from "./icons";
import { explain } from "./pulls";
import { bodyParts, pickOf, type Pick } from "./suggestions";
import { firstLine, initial, personName, type ReviewThread, type ThreadComment } from "./threads";
import "./ReviewThread.css";

export function ReviewThreadCard(props: {
  thread: ReviewThread;
  viewer: string;
  repo: string;
  unfolded: boolean;
  draft?: string;
  /** Draws a change someone suggested. Without it, it stays a code block. */
  suggestion?(pick: Pick): JSX.Element;
  onUnfold(unfolded: boolean): void;
  onSend(): Promise<void>;
  onDraft(text: string | null): void;
  onReply(body: string): Promise<void>;
  onResolve(resolved: boolean): Promise<void>;
}) {
  const [replying, setReplying] = createSignal(false);
  const [editingDraft, setEditingDraft] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string>();
  const first = () => props.thread.comments[0];
  const name = (login: string) => personName(login, props.viewer);

  const Body = (body: { comment: ThreadComment }) => (
    <Show
      when={props.suggestion && props.thread.side === "new" && !props.thread.outdated}
      fallback={<Markdown text={body.comment.body} repo={props.repo} chips />}
    >
      <For each={bodyParts(body.comment.body)}>
        {(part) =>
          part.kind === "text" ? (
            <Markdown text={part.text} repo={props.repo} chips />
          ) : (
            props.suggestion!(pickOf(props.thread, body.comment, part.index, part.lines))
          )
        }
      </For>
    </Show>
  );

  const resolve = (resolved: boolean) =>
    act(async () => {
      await props.onResolve(resolved);
      if (resolved) props.onUnfold(false);
    });

  const act = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    try {
      await work();
    } catch (reason) {
      setError(explain(reason));
    } finally {
      setBusy(false);
    }
  };

  const postDraft = (text: string) =>
    act(async () => {
      await props.onReply(text);
      props.onDraft(null);
      if (!props.thread.resolved && props.thread.canResolve) {
        await props.onResolve(true);
        props.onUnfold(false);
      }
    });

  return (
    <Show
      when={!props.thread.resolved || props.unfolded}
      fallback={
        <button type="button" class="comment-folded" aria-expanded="false" onClick={() => props.onUnfold(true)}>
          <span class="rt-folded-mark">
            <CheckMarkIcon />
          </span>
          <b>{name(first().author)}</b>
          <span class="comment-folded-text">· “{firstLine(first().body)}”</span>
          <span class="comment-folded-line">
            {props.thread.resolvedBy
              ? `Resolved by ${props.thread.resolvedBy === props.viewer ? "you" : props.thread.resolvedBy}`
              : "Resolved"}
          </span>
        </button>
      }
    >
      <article class="comment-card rt-card">
        <For each={props.thread.comments}>
          {(comment, index) => (
            <div class="rt-comment" classList={{ reply: index() > 0 }}>
              <header class="comment-head">
                <span class="comment-avatar" classList={{ mine: comment.author === props.viewer }} aria-hidden="true">
                  {initial(name(comment.author))}
                </span>
                <b>{name(comment.author)}</b>
                <span>{index() === 0 ? lineLabel(props.thread.line, props.thread.line) : "reply"}</span>
                <span class="comment-gap" />
                <Show when={index() === 0}>
                  <Show when={props.thread.outdated}>
                    <span class="comment-tag">Outdated</span>
                  </Show>
                  <span class="comment-tag" classList={{ open: !props.thread.resolved }}>
                    {props.thread.resolved ? "Resolved" : "Open"}
                  </span>
                </Show>
              </header>
              <div class="rt-body">
                <Body comment={comment} />
              </div>
            </div>
          )}
        </For>
        <Show when={props.draft !== undefined && !editingDraft() && props.draft}>
          {(text) => (
            <div class="rt-comment reply rt-draft">
              <header class="comment-head">
                <span class="comment-avatar agent" aria-hidden="true">
                  C
                </span>
                <b>Claude</b>
                <span>reply · not posted</span>
                <span class="comment-gap" />
                <span class="comment-tag">Draft</span>
              </header>
              <div class="rt-body">
                <Markdown text={text()} repo={props.repo} chips />
              </div>
              <div class="rt-actions">
                <button
                  type="button"
                  class="comment-button primary"
                  disabled={busy() || !props.thread.canReply}
                  onClick={() => void postDraft(text())}
                >
                  {busy()
                    ? "Posting…"
                    : props.thread.resolved || !props.thread.canResolve
                      ? "Post"
                      : "Post and resolve"}
                </button>
                <button type="button" class="comment-button" disabled={busy()} onClick={() => setEditingDraft(true)}>
                  Edit
                </button>
                <button
                  type="button"
                  class="comment-button quiet"
                  disabled={busy()}
                  onClick={() => props.onDraft(null)}
                >
                  Discard
                </button>
              </div>
            </div>
          )}
        </Show>
        <Show when={error()}>
          {(message) => (
            <p class="comment-error" role="alert">
              {message()}
            </p>
          )}
        </Show>
        <Show when={!replying() && !editingDraft() && !props.draft}>
          <div class="rt-actions">
            <Show when={props.thread.canReply}>
              <button type="button" class="comment-button" disabled={busy()} onClick={() => setReplying(true)}>
                Reply
              </button>
            </Show>
            <Show when={!props.thread.resolved && props.thread.canResolve}>
              <button type="button" class="comment-button" disabled={busy()} onClick={() => void resolve(true)}>
                {busy() ? "Resolving…" : "Resolve"}
              </button>
            </Show>
            <Show when={!props.thread.resolved}>
              <button
                type="button"
                class="comment-button quiet"
                disabled={busy()}
                onClick={() => void act(() => props.onSend())}
              >
                Send to Claude
              </button>
            </Show>
            <Show when={props.thread.resolved}>
              <Show when={props.thread.canUnresolve}>
                <button type="button" class="comment-button" disabled={busy()} onClick={() => void resolve(false)}>
                  {busy() ? "Reopening…" : "Unresolve"}
                </button>
              </Show>
              <button type="button" class="comment-button quiet" onClick={() => props.onUnfold(false)}>
                Fold
              </button>
            </Show>
          </div>
        </Show>
      </article>
      <Show when={editingDraft()}>
        <CommentComposer
          initial={props.draft ?? ""}
          action="Save"
          placeholder="Reply on GitHub"
          hint="Ctrl+Enter saves the draft · Esc cancels"
          onSave={async (body) => {
            props.onDraft(body);
            setEditingDraft(false);
          }}
          onCancel={() => setEditingDraft(false)}
        />
      </Show>
      <Show when={replying()}>
        <CommentComposer
          action="Reply"
          placeholder="Reply on GitHub"
          hint={
            <>
              Ctrl+Enter posts it · Esc cancels
              <PostsAs repo={props.repo} before=" · " />
            </>
          }
          onSave={async (body) => {
            try {
              await props.onReply(body);
            } catch (reason) {
              throw new Error(explain(reason));
            }
            setReplying(false);
          }}
          onCancel={() => setReplying(false)}
        />
      </Show>
    </Show>
  );
}
