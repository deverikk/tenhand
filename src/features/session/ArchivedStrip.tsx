import { createResource, onCleanup, Show } from "solid-js";
import { events, executeCommand } from "../../core";
import { Strip } from "../../ui/Strip";
import { ArchiveIcon } from "./ArchiveIcon";
import { current } from "./current";
import type { SessionSummary } from "./history";

/** Says that the session on screen is archived, above the message box. */
export function ArchivedStrip() {
  const [sessions, { refetch }] = createResource(() =>
    executeCommand<SessionSummary[]>("session.list").catch(() => []),
  );
  const sub = events.on("sidecar.event", ({ payload }) => payload.type === "sessions.changed" && void refetch());
  onCleanup(() => sub.dispose());
  const archived = () => sessions.latest?.some((session) => session.id === current.id() && session.archivedAt);
  return (
    <Show when={archived()}>
      <Strip icon={<ArchiveIcon />} title="This session is archived" body="Send a message to bring it back">
        <button
          type="button"
          class="strip-button"
          onClick={() => void executeCommand("session.unarchive", { sessionIds: [current.id()] })}
        >
          Bring back
        </button>
      </Strip>
    </Show>
  );
}
