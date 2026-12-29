import { getVersion } from "@tauri-apps/api/app";
import { createResource, Show } from "solid-js";
import { executeCommand } from "../../core";
import { matchesQuery, SettingRow } from "../../ui/SettingRow";
import { updateStatus } from "./status";
import { updateRow } from "./updates";
import "./UpdateRow.css";

export const UPDATE_KEYWORDS = ["update", "version", "release", "upgrade", "what's new", "changes", "notes"];

const NEWS_LABEL = "What’s new";
const NEWS_NOTE = "What changed in this version and earlier ones";

export function UpdateRow(props: { query: string }) {
  const [version] = createResource(getVersion);
  const label = () => `Tenhand ${version() ?? ""}`.trim();
  const text = () => updateRow(updateStatus());
  const query = () => (matchesQuery(props.query, ...UPDATE_KEYWORDS) ? "" : props.query);
  const run = (command: string) => void executeCommand(command).catch((error) => console.error("[updates]", error));

  return (
    <Show when={matchesQuery(query(), label(), text().note, NEWS_LABEL, NEWS_NOTE)}>
      <h2 class="settings-cap">Updates</h2>
      <SettingRow query={query()} label={label()} description={text().note}>
        <button
          type="button"
          class="update-button"
          classList={{ primary: text().restarts }}
          disabled={text().busy}
          onClick={() => run(text().restarts ? "updates.restart" : "updates.check")}
        >
          {text().button}
        </button>
      </SettingRow>
      <SettingRow query={query()} label={NEWS_LABEL} description={NEWS_NOTE}>
        <button type="button" class="update-button" onClick={() => run("updates.whatsNew")}>
          Show
        </button>
      </SettingRow>
    </Show>
  );
}
