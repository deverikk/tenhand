import { Show, type JSX } from "solid-js";
import "./SettingRow.css";

export const matchesQuery = (query: string, ...texts: (string | undefined)[]) => {
  const q = query.trim().toLowerCase();
  return !q || texts.some((text) => text?.toLowerCase().includes(q));
};

export function SettingRow(props: { query: string; label: string; description?: string; children: JSX.Element }) {
  return (
    <Show when={matchesQuery(props.query, props.label, props.description)}>
      <div class="setting-row">
        <span class="setting-text">
          <span class="setting-label">{props.label}</span>
          <Show when={props.description}>
            <span class="setting-description">{props.description}</span>
          </Show>
        </span>
        {props.children}
      </div>
    </Show>
  );
}

export function Switch(props: { label: string; checked: boolean; onChange(checked: boolean): void }) {
  return (
    <button
      type="button"
      class="switch"
      role="switch"
      aria-label={props.label}
      aria-checked={props.checked}
      onClick={() => props.onChange(!props.checked)}
    />
  );
}
