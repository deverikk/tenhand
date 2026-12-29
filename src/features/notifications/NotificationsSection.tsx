import { For, Show } from "solid-js";
import type { SettingsSectionProps } from "../../core";
import { Segmented } from "../../ui/Segmented";
import { matchesQuery, SettingRow, Switch } from "../../ui/SettingRow";
import { SelectMenu } from "../../ui/SelectMenu";
import { limitWarning, WARN_LEVELS } from "../usage";
import { BellIcon } from "./InboxPanel";
import { GITHUB_EVENTS, type GithubEvent } from "../github/githubEvents";
import { NOTIFIED_EVENTS, preferences, type Delivery, type GithubMode, type NotifiedEvent } from "./preferences";
import { REMIND_AFTER } from "./reminders";
import "./NotificationsSection.css";

const EVENTS: Record<NotifiedEvent, { label: string; description: string }> = {
  permission: { label: "Needs your OK", description: "Permission requests, questions and plans" },
  finished: { label: "Finished", description: "With a short summary" },
  failed: { label: "Failed", description: "A run stopped with an error" },
  limit: { label: "Plan limit is near", description: "Once for each limit until it resets" },
};

const remindLabel = (minutes: number) =>
  !minutes ? "Off" : minutes === 60 ? "After 1 hour" : `After ${minutes} minutes`;

const GITHUB: Record<GithubEvent, { label: string; description: string }> = {
  checksFailed: { label: "Checks failed", description: "On your pull requests" },
  reviewRequested: { label: "Review requested", description: "Someone asks for your review" },
  changesRequested: { label: "Changes requested", description: "On your pull requests" },
  newComment: { label: "New comment", description: "On your pull requests, from someone else" },
  readyToMerge: { label: "Ready to merge", description: "Checks passed and nothing blocks it" },
  conflict: { label: "Conflict appeared", description: "Your branch no longer merges cleanly" },
  claudeReviewed: { label: "Claude's review", description: "Claude is done reading a pull request you asked about" },
};

const GITHUB_OPTIONS: { value: GithubMode; label: string }[] = [
  { value: "on", label: "On" },
  { value: "silent", label: "Silent" },
  { value: "off", label: "Off" },
];

const GITHUB_NOTE =
  "Silent keeps it in the inbox without a toast. A pull request you're looking at shows a banner instead.";

const DELIVERY_OPTIONS: { value: Delivery; label: string }[] = [
  { value: "toast", label: "Toast" },
  { value: "app", label: "In app" },
  { value: "off", label: "Off" },
];

const DND_NOTE =
  "Windows Do not disturb is respected: toasts go quietly to the notification centre, and the inbox keeps them.";

export function NotificationsSection(props: SettingsSectionProps) {
  const value = preferences.value;
  const noPermission = () => value().events.permission.delivery === "off";

  const Remind = () => (
    <div class="notify-under">
      <SettingRow
        query={props.query}
        label="Remind me again"
        description={
          noPermission()
            ? "Needs your OK is off, so there are no reminders"
            : "When it still waits for you. At most 3 times"
        }
      >
        <span class="settings-select notify-select">
          <SelectMenu
            label="Remind me again"
            value={String(value().remindAfter)}
            text={remindLabel(value().remindAfter)}
            below
            disabled={noPermission()}
            options={REMIND_AFTER.map((minutes) => ({ value: String(minutes), label: remindLabel(minutes) }))}
            onSelect={(minutes) => preferences.update({ remindAfter: Number(minutes) })}
          />
        </span>
      </SettingRow>
    </div>
  );
  const WarnAt = () => (
    <div class="notify-under">
      <SettingRow
        query={props.query}
        label="Warn at"
        description="Also for the usage bar, its dot and the note above the message box"
      >
        <span class="settings-select notify-select short">
          <SelectMenu
            label="Warn at"
            value={String(limitWarning.value().percent)}
            text={`${limitWarning.value().percent}%`}
            below
            options={WARN_LEVELS.map((percent) => ({ value: String(percent), label: `${percent}%` }))}
            onSelect={(percent) => limitWarning.update({ percent: Number(percent) })}
          />
        </span>
      </SettingRow>
    </div>
  );

  return (
    <>
      <For each={NOTIFIED_EVENTS}>
        {(kind) => (
          <>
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
            {kind === "permission" && <Remind />}
            {kind === "limit" && <WarnAt />}
          </>
        )}
      </For>
      <SettingRow
        query={props.query}
        label="Answer from the toast"
        description="Approve a command shown in full, or reply to a question"
      >
        <Switch
          label="Answer from the toast"
          checked={value().approveFromToast}
          onChange={(approveFromToast) => preferences.update({ approveFromToast })}
        />
      </SettingRow>
      <Show when={matchesQuery(props.query, DND_NOTE)}>
        <p class="notify-note muted">{DND_NOTE}</p>
      </Show>
      <Show
        when={
          !props.query ||
          GITHUB_EVENTS.some((kind) =>
            matchesQuery(props.query, `GitHub ${GITHUB[kind].label} ${GITHUB[kind].description}`),
          )
        }
      >
        <h2 class="settings-cap notify-cap">GitHub</h2>
      </Show>
      <For each={GITHUB_EVENTS}>
        {(kind) => (
          <SettingRow query={props.query} label={GITHUB[kind].label} description={GITHUB[kind].description}>
            <span class="notify-controls">
              <Segmented
                label={`GitHub: ${GITHUB[kind].label}`}
                value={value().github[kind].mode}
                options={GITHUB_OPTIONS}
                onChange={(mode) => preferences.updateGithub(kind, { mode })}
              />
              <button
                type="button"
                class="notify-sound"
                aria-label={`Sound for ${GITHUB[kind].label}`}
                data-tip="Sound"
                aria-pressed={value().github[kind].sound}
                disabled={value().github[kind].mode !== "on"}
                onClick={() => preferences.updateGithub(kind, { sound: !value().github[kind].sound })}
              >
                <BellIcon />
              </button>
            </span>
          </SettingRow>
        )}
      </For>
      <Show when={matchesQuery(props.query, GITHUB_NOTE)}>
        <p class="notify-note muted">{GITHUB_NOTE}</p>
      </Show>
    </>
  );
}
