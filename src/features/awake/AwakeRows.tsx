import { Show } from "solid-js";
import { matchesQuery, SettingRow, Switch } from "../../ui/SettingRow";
import { awakeSettings } from "./settings";

const KEEP = "Keep the PC awake";
const KEEP_NOTE = "The screen can still turn off";
const WAITING = "Also while a loop sleeps";
const WAITING_NOTE = "Off, a loop goes on when the PC wakes up";
const BATTERY = "Also on battery";
const BATTERY_NOTE = "Drains the battery faster";

export const AWAKE_KEYWORDS = ["awake", "sleep", "power", "battery", "screen", "loop"];

export function AwakeRows(props: { query: string }) {
  const settings = awakeSettings.value;
  const query = () => (matchesQuery(props.query, ...AWAKE_KEYWORDS) ? "" : props.query);
  return (
    <Show when={matchesQuery(query(), KEEP, KEEP_NOTE, WAITING, WAITING_NOTE, BATTERY, BATTERY_NOTE)}>
      <h2 class="settings-cap">While agents work</h2>
      <SettingRow query={query()} label={KEEP} description={KEEP_NOTE}>
        <Switch label={KEEP} checked={settings().enabled} onChange={(enabled) => awakeSettings.update({ enabled })} />
      </SettingRow>
      <Show when={settings().enabled}>
        <SettingRow query={query()} label={WAITING} description={WAITING_NOTE}>
          <Switch
            label={WAITING}
            checked={settings().whileWaiting}
            onChange={(whileWaiting) => awakeSettings.update({ whileWaiting })}
          />
        </SettingRow>
        <SettingRow query={query()} label={BATTERY} description={BATTERY_NOTE}>
          <Switch
            label={BATTERY}
            checked={settings().onBattery}
            onChange={(onBattery) => awakeSettings.update({ onBattery })}
          />
        </SettingRow>
      </Show>
    </Show>
  );
}
