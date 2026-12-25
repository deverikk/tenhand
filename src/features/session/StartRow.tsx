import { SelectMenu } from "../../ui/SelectMenu";
import { SettingRow } from "../../ui/SettingRow";
import { START_LABELS, startSettings, type StartWith } from "./lastSession";

export const START_LABEL = "When Tenhand opens";
export const START_NOTE = "What you see first";

export function StartRow(props: { query: string }) {
  const value = () => startSettings.value().open;
  return (
    <SettingRow query={props.query} label={START_LABEL} description={START_NOTE}>
      <span class="settings-select closing-select">
        <SelectMenu
          label={START_LABEL}
          value={value()}
          text={START_LABELS[value()]}
          below
          options={(Object.keys(START_LABELS) as StartWith[]).map((choice) => ({
            value: choice,
            label: START_LABELS[choice],
          }))}
          onSelect={(open) => startSettings.update({ open })}
        />
      </span>
    </SettingRow>
  );
}
