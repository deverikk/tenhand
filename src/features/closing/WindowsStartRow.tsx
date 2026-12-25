import { invoke } from "@tauri-apps/api/core";
import { createResource, createSignal } from "solid-js";
import { SettingRow, Switch } from "../../ui/SettingRow";

export const WINDOWS_START_LABEL = "Open Tenhand when Windows starts";
export const WINDOWS_START_NOTE = "It waits in the tray, by the clock";

export function WindowsStartRow(props: { query: string }) {
  const [problem, setProblem] = createSignal<string>();
  // Asked each time, as it can also be turned off in Windows.
  const [on, { mutate, refetch }] = createResource(() => invoke<boolean>("starts_with_windows"));

  const change = async (next: boolean) => {
    mutate(next);
    try {
      await invoke("set_start_with_windows", { on: next });
      setProblem(undefined);
    } catch (error) {
      setProblem(String(error));
      void refetch();
    }
  };

  return (
    <SettingRow query={props.query} label={WINDOWS_START_LABEL} description={problem() ?? WINDOWS_START_NOTE}>
      <Switch label={WINDOWS_START_LABEL} checked={on.latest ?? false} onChange={(next) => void change(next)} />
    </SettingRow>
  );
}
