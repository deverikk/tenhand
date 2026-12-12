import { createMemo, createSignal, For, Show } from "solid-js";
import { Dynamic } from "solid-js/web";
import { settingsSections, type SettingsSection } from "../../core";
import { SearchIcon } from "./icons";
import { matchesQuery } from "../../ui/SettingRow";
import "./Settings.css";

const [selectedId, setSelectedId] = createSignal<string | null>(null);

export const selectSection = (id: string) => setSelectedId(id);

export function SettingsPane() {
  const [query, setQuery] = createSignal("");
  const sections = () => settingsSections.all().sort((a, b) => a.order - b.order);
  const titleMatches = (section: SettingsSection) => matchesQuery(query(), section.title);
  const visible = createMemo(() =>
    sections().filter((section) => titleMatches(section) || matchesQuery(query(), ...(section.keywords ?? []))),
  );
  const selected = () => visible().find((section) => section.id === selectedId()) ?? visible()[0];

  return (
    <section class="settings">
      <nav class="settings-nav" aria-label="Settings sections">
        <label class="settings-search">
          <SearchIcon />
          <input
            type="search"
            placeholder="Search settings"
            aria-label="Search settings"
            value={query()}
            onInput={(e) => setQuery(e.currentTarget.value)}
          />
        </label>
        <For each={visible()}>
          {(section) => (
            <button
              type="button"
              class="settings-nav-item"
              aria-current={section === selected() ? "page" : undefined}
              onClick={() => setSelectedId(section.id)}
            >
              <Dynamic component={section.icon} />
              <span>{section.title}</span>
            </button>
          )}
        </For>
      </nav>
      <div class="settings-page">
        <Show when={selected()} fallback={<p class="settings-empty muted">No settings match “{query().trim()}”.</p>}>
          {(section) => (
            <div class="settings-body">
              <h1>{section().title}</h1>
              <Show when={section().description}>
                <p class="settings-description muted">{section().description}</p>
              </Show>
              <Dynamic component={section().component} query={titleMatches(section()) ? "" : query()} />
            </div>
          )}
        </Show>
      </div>
    </section>
  );
}
