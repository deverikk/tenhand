import { For, Match, Show, Switch } from "solid-js";
import type { Pick } from "./suggestions";
import type { Suggestions } from "./suggestionStore";
import "./Suggestion.css";

export function Suggestion(props: {
  pick: Pick;
  store: Suggestions;
  /** Why nobody can apply it from here. */
  blocked: string | null;
  open: boolean;
  onAskClaude(): void;
}) {
  const busy = () => props.store.doing() !== null;
  const rival = () => props.store.clashOf(props.pick);
  return (
    <div class="sg">
      <div class="sg-diff" role="group" aria-label="Suggested change">
        <For each={props.pick.was ?? []}>
          {(line, at) => (
            <div class="sg-line old">
              <span class="sg-number">{props.pick.line + at()}</span>
              <span class="sg-sign">−</span>
              <code>{line}</code>
            </div>
          )}
        </For>
        <For each={props.pick.lines}>
          {(line, at) => (
            <div class="sg-line new">
              <span class="sg-number">{props.pick.line + at()}</span>
              <span class="sg-sign">+</span>
              <code>{line}</code>
            </div>
          )}
        </For>
        <Show when={!props.pick.lines.length && !props.pick.was}>
          <div class="sg-line old">
            <code>Takes these lines out</code>
          </div>
        </Show>
      </div>
      <Show when={props.open}>
        <Switch>
          <Match when={props.store.isApplied(props.pick)}>
            <p class="sg-note">Applied, not pushed yet</p>
          </Match>
          <Match when={props.blocked}>{(why) => <p class="sg-note">{why()}</p>}</Match>
          <Match when={props.store.isMoved(props.pick)}>
            <div class="sg-acts">
              <p class="sg-note">
                <b>This suggestion doesn't fit any more.</b> The line has changed since.
              </p>
              <button type="button" class="comment-button" onClick={() => props.onAskClaude()}>
                Ask Claude
              </button>
            </div>
          </Match>
          <Match when={props.store.isPicked(props.pick)}>
            <div class="sg-acts">
              <p class="sg-note">Picked</p>
              <button
                type="button"
                class="comment-button quiet"
                disabled={busy()}
                onClick={() => props.store.drop(props.pick)}
              >
                Take out
              </button>
            </div>
          </Match>
          <Match when={rival()}>
            {(other) => (
              <div class="sg-acts">
                <p class="sg-note">
                  {other().by === props.pick.by ? "Another picked suggestion" : `${other().by}'s picked suggestion`}{" "}
                  changes the same lines.
                </p>
                <button
                  type="button"
                  class="comment-button"
                  disabled={busy()}
                  onClick={() => props.store.add(props.pick)}
                >
                  Use this one instead
                </button>
              </div>
            )}
          </Match>
          <Match when={true}>
            <div class="sg-acts">
              <button
                type="button"
                class="comment-button primary"
                disabled={busy()}
                onClick={() => void props.store.apply([props.pick])}
              >
                {props.store.doing() === "apply" ? "Applying…" : "Apply"}
              </button>
              <button
                type="button"
                class="comment-button"
                disabled={busy()}
                onClick={() => props.store.add(props.pick)}
              >
                Add to batch
              </button>
            </div>
          </Match>
        </Switch>
      </Show>
    </div>
  );
}
