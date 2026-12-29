import { onMount, Show } from "solid-js";
import type { SettingsSectionProps } from "../../core";
import { matchesQuery } from "../../ui/SettingRow";
import { CheckList } from "./CheckList";
import { DiagnosticsRow } from "./DiagnosticsRow";
import { readiness } from "./readiness";
import { TourRow } from "./TourRow";
import "./SetupSection.css";

export const SETUP_KEYWORDS = ["setup", "install", "claude code", "sign in", "git", "git bash", "version"];

export function SetupSection(props: SettingsSectionProps) {
  onMount(() => void readiness.check());
  return (
    <>
      <Show when={matchesQuery(props.query, ...SETUP_KEYWORDS)}>
        <div class="ready-head">
          <h2 class="settings-cap">This PC</h2>
          <button
            type="button"
            class="strip-button"
            aria-disabled={readiness.checking()}
            onClick={() => void readiness.check()}
          >
            {readiness.checking() ? "Checking…" : "Check again"}
          </button>
        </div>
        <CheckList />
      </Show>
      <TourRow query={props.query} />
      <DiagnosticsRow query={props.query} />
    </>
  );
}
