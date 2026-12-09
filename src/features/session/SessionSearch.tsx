import { createEffect, createResource, createSignal, For, on, onCleanup, Show } from "solid-js";
import { executeCommand } from "../../core";
import { current } from "./current";
import { hasMatch, markedParts, sessionPlace, timeAgo, type SearchHit } from "./history";

const SETTLE_MS = 150;

function Marks(props: { text: string }) {
  return <For each={markedParts(props.text)}>{(part) => (part.match ? <mark>{part.text}</mark> : part.text)}</For>;
}

export function SearchResults(props: { query: string; now: number; wait: string }) {
  const [settled, setSettled] = createSignal(props.query);
  let timer: number | undefined;
  createEffect(
    on(
      () => props.query,
      (query) => {
        clearTimeout(timer);
        timer = window.setTimeout(() => setSettled(query), SETTLE_MS);
      },
      { defer: true },
    ),
  );
  onCleanup(() => clearTimeout(timer));

  const [hits] = createResource(settled, (query) => executeCommand<SearchHit[]>("session.search", { query }));
  const blocked = (hit: SearchHit) => current.busy() && hit.id !== current.id();

  return (
    <div class="session-scroll">
      <Show when={!hits.error} fallback={<p class="session-list-note">{String(hits.error)}</p>}>
        <Show
          when={hits.latest?.length}
          fallback={
            <Show when={hits.state === "ready"}>
              <p class="session-list-note">No sessions match.</p>
            </Show>
          }
        >
          <ul aria-label="Search results">
            <For each={hits.latest}>
              {(hit) => (
                <li class="session-item">
                  <button
                    type="button"
                    class="session-row session-hit"
                    data-session={hit.id}
                    aria-current={hit.id === current.id() ? "true" : undefined}
                    disabled={blocked(hit)}
                    title={blocked(hit) ? props.wait : undefined}
                    onClick={() => current.open(hit.id)}
                  >
                    <span class="session-title">
                      <Show when={hit.title} fallback="Untitled session">
                        <Marks text={hit.title} />
                      </Show>
                    </span>
                    <Show
                      when={hasMatch(hit.snippet)}
                      fallback={
                        <span class="session-meta">
                          {sessionPlace(hit)} · {timeAgo(hit.updatedAt, props.now)}
                        </span>
                      }
                    >
                      <span class="session-snippet">
                        <Marks text={hit.snippet} />
                      </span>
                    </Show>
                  </button>
                </li>
              )}
            </For>
          </ul>
        </Show>
      </Show>
    </div>
  );
}
