import { For, Show } from "solid-js";
import type { SettingsSectionProps } from "../../core";
import { Segmented } from "../../ui/Segmented";
import { matchesQuery, SettingRow, Switch } from "../../ui/SettingRow";
import { BellIcon } from "./InboxPanel";
import { NOTIFIED_EVENTS, preferences, type Delivery, type NotifiedEvent } from "./preferences";
import "./NotificationsSection.css";

const EVENTS: Record<NotifiedEvent, { label: string; description: string }> = {
  permission: { label: "Needs your OK", description: "Permission prompts" },
  finished: { label: "Finished", description: "With a short summary" },
  failed: { label: "Failed", description: "A run stopped with an error" },
};

const DELIVERY_OPTIONS: { value: Delivery; label: string }[] = [
  { value: "toast", label: "Toast" },
  { value: "app", label: "In app" },
  { value: "off", label: "Off" },
];

const DND_NOTE =
  "Windows Do not disturb is respected: toasts go quietly to the notification centre, and the inbox keeps them.";

export function NotificationsSection(props: SettingsSectionProps) {
  const value = preferences.value;

  return (
    <>
      <For each={NOTIFIED_EVENTS}>
        {(kind) => (
          <SettingRow query={props.query} label={EVENTS[kind].label} description={EVENTS[kind].description}>
            <span class="notify-controls">
              <Segmented
                label={EVENTS[kind].label}
                value={value().events[kind].delivery}
                options={DELIVERY_OPTIONS}
                onChange={(delivery) => preferences.updateEvent(kind, { delivery })}
              />
              <button
                type="button"
                class="notify-sound"
                aria-label={`Sound for ${EVENTS[kind].label}`}
                data-tip="Sound"
                aria-pressed={value().events[kind].sound}
                disabled={value().events[kind].delivery === "off"}
                onClick={() => preferences.updateEvent(kind, { sound: !value().events[kind].sound })}
              >
                <BellIcon />
              </button>
            </span>
          </SettingRow>
        )}
      </For>
      <SettingRow
        query={props.query}
        label="Approve from the toast"
        description="Only for actions shown in full, like one command"
      >
        <Switch
          label="Approve from the toast"
          checked={value().approveFromToast}
          onChange={(approveFromToast) => preferences.update({ approveFromToast })}
        />
      </SettingRow>
      <Show when={matchesQuery(props.query, DND_NOTE)}>
        <p class="notify-note muted">{DND_NOTE}</p>
      </Show>
    </>
  );
}
