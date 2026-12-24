import { Show } from "solid-js";
import type { SettingsSectionProps } from "../../core";
import { SelectMenu } from "../../ui/SelectMenu";
import { matchesQuery, SettingRow } from "../../ui/SettingRow";
import { AwakeRows } from "../awake";
import { EditorRow } from "../editor";
import { ArchiveRows, ChatRows, MessageBoxRows } from "../session";
import { ON_CLOSE, ON_CLOSE_LABELS } from "./closing";
import { closingSettings } from "./settings";
import "./GeneralSection.css";

const LABEL = "Closing the window";
const DESCRIPTION = "What happens to agents that are working";

export function GeneralSection(props: SettingsSectionProps) {
  const value = () => closingSettings.value().onClose;
  return (
    <>
      <Show when={matchesQuery(props.query, LABEL, DESCRIPTION)}>
        <h2 class="settings-cap">Startup</h2>
      </Show>
      <SettingRow query={props.query} label={LABEL} description={DESCRIPTION}>
        <span class="settings-select closing-select">
          <SelectMenu
            label={LABEL}
            value={value()}
            text={ON_CLOSE_LABELS[value()]}
            below
            options={ON_CLOSE.map((choice) => ({ value: choice, label: ON_CLOSE_LABELS[choice] }))}
            onSelect={(onClose) => closingSettings.update({ onClose })}
          />
        </span>
      </SettingRow>
      <AwakeRows query={props.query} />
      <MessageBoxRows query={props.query} />
      <ChatRows query={props.query} />
      <ArchiveRows query={props.query} />
      <EditorRow query={props.query} />
    </>
  );
}
