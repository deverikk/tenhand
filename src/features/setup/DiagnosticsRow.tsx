import { createSignal, onCleanup, Show } from "solid-js";
import { matchesQuery, SettingRow } from "../../ui/SettingRow";
import { diagnostics } from "./diagnostics";
import "../../ui/Strip.css";
import "./DiagnosticsRow.css";

const LABEL = "Copy diagnostics";
const DESCRIPTION = "Versions, settings and the latest log lines, for a bug report";

export const DIAGNOSTICS_KEYWORDS = ["diagnostics", "bug", "report", "log", "logs", "problem", "help"];

export function DiagnosticsRow(props: { query: string }) {
  const [copied, setCopied] = createSignal<"yes" | "failed">();
  const query = () => (matchesQuery(props.query, ...DIAGNOSTICS_KEYWORDS) ? "" : props.query);
  onCleanup(diagnostics.clear);

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied("yes");
    } catch (error) {
      console.error("[setup] could not copy the diagnostics", error);
      setCopied("failed");
    }
    setTimeout(() => setCopied(), 1500);
  };

  return (
    <Show when={matchesQuery(query(), LABEL, DESCRIPTION)}>
      <h2 class="settings-cap diagnostics-cap">Diagnostics</h2>
      <SettingRow query={query()} label={LABEL} description={DESCRIPTION}>
        <button
          type="button"
          class="strip-button"
          aria-disabled={diagnostics.reading()}
          onClick={() => void diagnostics.read()}
        >
          {diagnostics.reading() ? "Gathering…" : diagnostics.text() ? "Refresh" : "Show"}
        </button>
      </SettingRow>
      <Show when={diagnostics.failed()}>
        <p class="diagnostics-error" role="alert">
          Couldn't gather the diagnostics. Try again.
        </p>
      </Show>
      <Show when={diagnostics.text()}>
        {(text) => (
          <>
            <p class="diagnostics-note">
              Tokens, folders, email addresses and your user name are taken out. Read it before you share it. Nothing is
              sent.
            </p>
            <pre class="diagnostics-text" tabindex="0" aria-label="Diagnostics">
              {text()}
            </pre>
            <button type="button" class="strip-button primary" onClick={() => void copy(text())}>
              {copied() === "yes" ? "Copied" : copied() === "failed" ? "Copy failed" : "Copy"}
            </button>
          </>
        )}
      </Show>
    </Show>
  );
}
