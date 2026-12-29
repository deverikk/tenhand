import { Show } from "solid-js";
import { matchesQuery, SettingRow, Switch } from "../../ui/SettingRow";
import { Segmented } from "../../ui/Segmented";
import { chatDetail } from "./chatDetail";
import { DETAIL_NAMES, DETAILS } from "./folding";
import { sinceLeftSettings } from "./sinceLeft";
import { showingHooks } from "./showingHooks";

const DETAIL = "How much the chat shows";
const DETAIL_NOTE =
  "Summary is only answers. Normal sums up the steps between them in a line. Everything shows each step, thinking and hooks. Each session can have its own.";
const LABEL = "Show every hook in the chat";
const NOTE = "Also those that just did their job. One that stops, changes or breaks something always shows.";

const SINCE = "Since you left";
const SINCE_NOTE = "Opens a chat where you stopped reading, with a short recap. It costs nothing.";

export const CHAT_KEYWORDS = ["chat", "recap", "unread", "hook", "hooks", "script", "detail", "summary", "thinking"];

export function ChatRows(props: { query: string }) {
  const query = () => (matchesQuery(props.query, ...CHAT_KEYWORDS) ? "" : props.query);
  return (
    <Show when={matchesQuery(query(), LABEL, NOTE, DETAIL, DETAIL_NOTE, SINCE, SINCE_NOTE)}>
      <h2 class="settings-cap">Chat</h2>
      <SettingRow query={query()} label={DETAIL} description={DETAIL_NOTE}>
        <Segmented
          label={DETAIL}
          value={chatDetail.usual()}
          options={DETAILS.map((value) => ({ value, label: DETAIL_NAMES[value] }))}
          onChange={chatDetail.setUsual}
        />
      </SettingRow>
      <SettingRow query={query()} label={SINCE} description={SINCE_NOTE}>
        <Switch
          label={SINCE}
          checked={sinceLeftSettings.value().on}
          onChange={(on) => sinceLeftSettings.update({ on })}
        />
      </SettingRow>
      <SettingRow query={query()} label={LABEL} description={NOTE}>
        <Switch label={LABEL} checked={showingHooks.value().all} onChange={(all) => showingHooks.update({ all })} />
      </SettingRow>
    </Show>
  );
}
