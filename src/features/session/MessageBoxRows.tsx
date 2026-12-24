import { Show } from "solid-js";
import { matchesQuery, SettingRow, Switch } from "../../ui/SettingRow";
import { suggesting } from "./suggestion";

const LABEL = "Suggest the next message";
const NOTE = "After each reply but the first, in grey in the empty message box. Uses a little of your plan every time.";

export const MESSAGE_BOX_KEYWORDS = ["suggest", "suggestion", "next message", "message box", "tokens"];

export function MessageBoxRows(props: { query: string }) {
  const query = () => (matchesQuery(props.query, ...MESSAGE_BOX_KEYWORDS) ? "" : props.query);
  return (
    <Show when={matchesQuery(query(), LABEL, NOTE)}>
      <h2 class="settings-cap">Message box</h2>
      <SettingRow query={query()} label={LABEL} description={NOTE}>
        <Switch label={LABEL} checked={suggesting.value().on} onChange={(on) => suggesting.update({ on })} />
      </SettingRow>
    </Show>
  );
}
