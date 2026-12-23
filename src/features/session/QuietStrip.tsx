import { Show } from "solid-js";
import { Strip } from "../../ui/Strip";
import { ArchiveIcon } from "./ArchiveIcon";
import { archiveSettings } from "./archiveSettings";
import type { createAutoArchive } from "./autoArchive";
import "./QuietStrip.css";

/** Asks before quiet sessions are archived for the first time. */
export function QuietStrip(props: { auto: ReturnType<typeof createAutoArchive> }) {
  const count = () => props.auto.asking().length;
  return (
    <Show when={count()}>
      <div class="quiet-strip">
        <Strip
          icon={<ArchiveIcon />}
          title={`Archive ${count()} quiet ${count() === 1 ? "session" : "sessions"}?`}
          body={`No messages for ${archiveSettings.value().quietDays} days. They move to Archived at the end of the list, and later ones follow by themselves.`}
        >
          <button type="button" class="strip-button quiet" onClick={() => props.auto.decline()}>
            Never
          </button>
          <button type="button" class="strip-button primary" onClick={() => void props.auto.agree()}>
            Archive {count()}
          </button>
        </Strip>
      </div>
    </Show>
  );
}
