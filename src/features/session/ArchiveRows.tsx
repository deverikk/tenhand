import { Show } from "solid-js";
import { SelectMenu } from "../../ui/SelectMenu";
import { matchesQuery, SettingRow, Switch } from "../../ui/SettingRow";
import { QUIET_CHOICES } from "./archive";
import { archiveSettings } from "./archiveSettings";
import { spendingSettings } from "./sessionSettings";
import { shortAmount } from "./spending";

const LIMIT = "Spending limit for new sessions";
const LIMIT_NOTE = "Claude stops and asks once a session has cost this much";
const NEW_LIMITS = [2, 5, 10, 20, 50];
const MERGED = "Archive after its pull request merges";
const MERGED_NOTE = "The branch is done, so the session is too";
const QUIET = "Archive quiet sessions";
const QUIET_NOTE = "Counted from the last message in it";
const TELL = "Tell me when it happens";
const TELL_NOTE = "One line in the inbox, no toast";

export const ARCHIVE_KEYWORDS = [
  "limit",
  "spending",
  "cost",
  "budget",
  "archive",
  "sessions",
  "tidy",
  "merge",
  "quiet",
];

const limitLabel = (usd: number | null) => (usd === null ? "No limit" : shortAmount(usd));
const label = (days: number) => (days ? `After ${days} days` : "Never");

export function ArchiveRows(props: { query: string }) {
  const settings = archiveSettings.value;
  const query = () => (matchesQuery(props.query, ...ARCHIVE_KEYWORDS) ? "" : props.query);
  return (
    <Show when={matchesQuery(query(), LIMIT, LIMIT_NOTE, MERGED, MERGED_NOTE, QUIET, QUIET_NOTE, TELL, TELL_NOTE)}>
      <h2 class="settings-cap">Sessions</h2>
      <SettingRow query={query()} label={LIMIT} description={LIMIT_NOTE}>
        <span class="settings-select">
          <SelectMenu
            label={LIMIT}
            value={String(spendingSettings.value().newLimit ?? "")}
            text={limitLabel(spendingSettings.value().newLimit)}
            below
            options={[null, ...NEW_LIMITS].map((usd) => ({ value: String(usd ?? ""), label: limitLabel(usd) }))}
            onSelect={(usd) => spendingSettings.update({ newLimit: Number(usd) || null })}
          />
        </span>
      </SettingRow>
      <SettingRow query={query()} label={MERGED} description={MERGED_NOTE}>
        <Switch
          label={MERGED}
          checked={settings().afterMerge}
          onChange={(afterMerge) => archiveSettings.update({ afterMerge, mergedSince: Date.now() })}
        />
      </SettingRow>
      <SettingRow query={query()} label={QUIET} description={QUIET_NOTE}>
        <span class="settings-select">
          <SelectMenu
            label={QUIET}
            value={String(settings().quietDays)}
            text={label(settings().quietDays)}
            below
            options={QUIET_CHOICES.map((days) => ({ value: String(days), label: label(days) }))}
            onSelect={(days) => archiveSettings.update({ quietDays: Number(days), agreed: false })}
          />
        </span>
      </SettingRow>
      <SettingRow query={query()} label={TELL} description={TELL_NOTE}>
        <Switch label={TELL} checked={settings().tell} onChange={(tell) => archiveSettings.update({ tell })} />
      </SettingRow>
    </Show>
  );
}
