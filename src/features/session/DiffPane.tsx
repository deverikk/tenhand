import { createEffect, createSignal, on, Show } from "solid-js";
import type { PaneProps } from "../../core";
import { EmptyState } from "../../ui/EmptyState";
import { current } from "./current";
import { ReviewPage } from "./ReviewPage";
import { runs } from "./runs";
import "./DiffPane.css";

export function DiffIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M5 2.5v8M2.5 5h5M3 13.5h4M11 2.5v11M8.5 11 11 13.5 13.5 11" />
    </svg>
  );
}

const paneTitle = (count: number | null) =>
  count === null ? "Diff" : `Diff · ${count} ${count === 1 ? "file" : "files"}`;

// Shows the changes of whichever session the chat pane has open.
export function DiffPane(props: PaneProps) {
  const sessionId = () => {
    if (current.onPage()) return null;
    const shown = current.session();
    return shown.saved || runs.get(shown.id)?.turns.length ? shown.id : null;
  };
  const [count, setCount] = createSignal<number | null>(null);
  const [repository, setRepository] = createSignal<string | null>(null);
  createEffect(
    on(sessionId, () => {
      setCount(null);
      setRepository(null);
    }),
  );
  createEffect(() => props.setTitle(paneTitle(count())));

  return (
    <Show
      when={sessionId()}
      keyed
      fallback={
        <EmptyState
          class="diff-pane-empty"
          icon={<DiffIcon />}
          title="Nothing to review yet"
          body="Open a session, and the files it changed show up here."
        />
      }
    >
      {(id) => (
        <Show when={{ root: repository() }} keyed>
          {({ root }) => (
            <ReviewPage sessionId={id} repository={root} onRepository={setRepository} onFileCount={setCount} />
          )}
        </Show>
      )}
    </Show>
  );
}
