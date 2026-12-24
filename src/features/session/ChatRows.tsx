import { Show } from "solid-js";
import { matchesQuery, SettingRow, Switch } from "../../ui/SettingRow";
import { showingHooks } from "./showingHooks";

const LABEL = "Show every hook in the chat";
const NOTE = "Also those that just did their job. One that stops, changes or breaks something always shows.";

export const CHAT_KEYWORDS = ["chat", "hook", "hooks", "script"];

export function ChatRows(props: { query: string }) {
  const query = () => (matchesQuery(props.query, ...CHAT_KEYWORDS) ? "" : props.query);
  return (
    <Show when={matchesQuery(query(), LABEL, NOTE)}>
      <h2 class="settings-cap">Chat</h2>
      <SettingRow query={query()} label={LABEL} description={NOTE}>
        <Switch label={LABEL} checked={showingHooks.value().all} onChange={(all) => showingHooks.update({ all })} />
      </SettingRow>
    </Show>
  );
}
