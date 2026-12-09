import { createResource, createSignal, For, onCleanup, Show } from "solid-js";
import { events, executeCommand } from "../../core";
import { current } from "./current";
import { sessionPlace, sessionTitle, timeAgo, type SessionSummary } from "./history";
import "./SessionList.css";

export function SessionList() {
  const [sessions, { refetch }] = createResource(() => executeCommand<SessionSummary[]>("session.list"));
  const [now, setNow] = createSignal(Date.now());

  const clock = setInterval(() => setNow(Date.now()), 30_000);
  const sub = events.on("sidecar.event", ({ payload: event }) => {
    if (event.type === "sessions.changed") void refetch();
  });
  onCleanup(() => {
    clearInterval(clock);
    sub.dispose();
  });

  return (
    <nav class="session-list" aria-label="Sessions">
      <div class="session-list-head">
        <h2>Sessions</h2>
        <button
          type="button"
          class="session-new"
          aria-label="New session"
          title={current.busy() ? "Wait for the reply to finish" : "New session"}
          disabled={current.busy()}
          onClick={() => current.startNew()}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M8 3v10M3 8h10" />
          </svg>
        </button>
      </div>
      <Show when={!sessions.error} fallback={<p class="session-list-note">{String(sessions.error)}</p>}>
        <Show
          when={sessions.latest?.length}
          fallback={
            <Show when={sessions.state === "ready"}>
              <p class="session-list-note">Your sessions will show up here.</p>
            </Show>
          }
        >
          <ul>
            <For each={sessions.latest}>
              {(session) => (
                <li>
                  <button
                    type="button"
                    class="session-row"
                    aria-current={session.id === current.id() ? "true" : undefined}
                    disabled={current.busy() && session.id !== current.id()}
                    title={current.busy() && session.id !== current.id() ? "Wait for the reply to finish" : undefined}
                    onClick={() => current.open(session.id)}
                  >
                    <span class="session-title">{sessionTitle(session)}</span>
                    <span class="session-meta">
                      {sessionPlace(session)} · {timeAgo(session.updatedAt, now())}
                      <Show when={session.outcome === "failed"}>
                        {" · "}
                        <span class="session-failed">Failed</span>
                      </Show>
                    </span>
                  </button>
                </li>
              )}
            </For>
          </ul>
        </Show>
      </Show>
    </nav>
  );
}
