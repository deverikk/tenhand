import { getVersion } from "@tauri-apps/api/app";
import { createResource, Show } from "solid-js";
import { executeCommand } from "../../core";
import { matchesQuery, SettingRow } from "../../ui/SettingRow";
import { updateStatus } from "./status";
import { updateRow } from "./updates";
import "./UpdateRow.css";

export const UPDATE_KEYWORDS = ["update", "version", "release", "upgrade"];

export function UpdateRow(props: { query: string }) {
  const [version] = createResource(getVersion);
  const label = () => `Tenhand ${version() ?? ""}`.trim();
  const text = () => updateRow(updateStatus());
  const query = () => (matchesQuery(props.query, ...UPDATE_KEYWORDS) ? "" : props.query);
  const press = () =>
    void executeCommand(text().restarts ? "updates.restart" : "updates.check").catch((error) =>
      console.error("[updates]", error),
    );

  return (
    <Show when={matchesQuery(query(), label(), text().note)}>
      <h2 class="settings-cap">Updates</h2>
      <SettingRow query={query()} label={label()} description={text().note}>
        <button
          type="button"
          class="update-button"
          classList={{ primary: text().restarts }}
          disabled={text().busy}
          onClick={press}
        >
          {text().button}
        </button>
      </SettingRow>
    </Show>
  );
}
