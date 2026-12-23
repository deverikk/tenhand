import { onMount } from "solid-js";
import type { SettingsSectionProps } from "../../core";
import { SelectMenu } from "../../ui/SelectMenu";
import { SettingRow, Switch } from "../../ui/SettingRow";
import { shells, terminalSettings } from "./settings";
import { shellName, TEXT_SIZES } from "./shells";

export function TerminalSection(props: SettingsSectionProps) {
  const settings = terminalSettings.value;
  onMount(() => void shells.look());
  const size = (value: number) => `${value} px`;

  return (
    <>
      <SettingRow query={props.query} label="Shell" description="For new terminals">
        <span class="settings-select">
          <SelectMenu
            label="Shell"
            value={shells.preferred()}
            text={shellName(shells.preferred())}
            below
            options={shells.found().map(({ id, name, wsl }) => ({
              value: id,
              label: name,
              note: wsl ? "WSL" : undefined,
            }))}
            onOpen={() => void shells.look()}
            onSelect={(shell) => terminalSettings.update({ shell })}
          />
        </span>
      </SettingRow>
      <SettingRow query={props.query} label="Text size">
        <span class="settings-select">
          <SelectMenu
            label="Text size"
            value={String(settings().textSize)}
            text={size(settings().textSize)}
            below
            options={TEXT_SIZES.map((value) => ({ value: String(value), label: size(value) }))}
            onSelect={(value) => terminalSettings.update({ textSize: Number(value) })}
          />
        </span>
      </SettingRow>
      <SettingRow
        query={props.query}
        label="Copy when selecting"
        description={settings().copyOnSelect ? "The bar to send it to Claude stays away" : "Off, so the bar can show"}
      >
        <Switch
          label="Copy when selecting"
          checked={settings().copyOnSelect}
          onChange={(copyOnSelect) => terminalSettings.update({ copyOnSelect })}
        />
      </SettingRow>
      <SettingRow query={props.query} label="Ask before closing" description="If something still runs">
        <Switch
          label="Ask before closing"
          checked={settings().askBeforeClosing}
          onChange={(askBeforeClosing) => terminalSettings.update({ askBeforeClosing })}
        />
      </SettingRow>
    </>
  );
}
