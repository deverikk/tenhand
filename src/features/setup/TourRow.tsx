import { Show } from "solid-js";
import { executeCommand } from "../../core";
import { matchesQuery, SettingRow } from "../../ui/SettingRow";
import "../../ui/Strip.css";

const LABEL = "Tour of Tenhand";
const DESCRIPTION = "What it can do and how, in ten short steps";

export const TOUR_KEYWORDS = ["tour", "welcome", "introduction", "tutorial", "learn", "guide", "help"];

export function TourRow(props: { query: string }) {
  const query = () => (matchesQuery(props.query, ...TOUR_KEYWORDS) ? "" : props.query);
  return (
    <Show when={matchesQuery(query(), LABEL, DESCRIPTION)}>
      <h2 class="settings-cap diagnostics-cap">Getting to know it</h2>
      <SettingRow query={query()} label={LABEL} description={DESCRIPTION}>
        <button type="button" class="strip-button" onClick={() => void executeCommand("setup.tour")}>
          Show
        </button>
      </SettingRow>
    </Show>
  );
}
