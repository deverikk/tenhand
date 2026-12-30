import { createSignal, For, Show } from "solid-js";
import type { SettingsSectionProps } from "../../core";
import { fileIcons, fileIconSets } from "../../ui/fileIcons";
import { SelectMenu } from "../../ui/SelectMenu";
import { isOwnTheme, ownThemes } from "./ownThemes";
import { appearance, CODE_FONTS, ZOOM_LEVELS, THEMES, THEME_LABELS } from "./appearance";
import { matchesQuery, SettingRow, Switch } from "../../ui/SettingRow";

export function AppearanceSection(props: SettingsSectionProps) {
  const value = appearance.value;
  // Zoom scales the slider too, so it applies on release; zooming mid-drag moves the thumb under the pointer.
  const [draft, setDraft] = createSignal<number | null>(null);
  const zoomIndex = () => draft() ?? ZOOM_LEVELS.indexOf(value().zoom);
  const percent = () => `${Math.round(ZOOM_LEVELS[zoomIndex()] * 100)}%`;

  return (
    <>
      <Show
        when={matchesQuery(props.query, "Theme", "light", "dark", "system", ...ownThemes().map(({ title }) => title))}
      >
        <h2 class="settings-cap" id="settings-theme">
          Theme
        </h2>
        <div class="theme-cards" role="radiogroup" aria-labelledby="settings-theme">
          <For each={THEMES}>
            {(theme) => (
              <button
                type="button"
                role="radio"
                class="theme-card"
                aria-checked={!value().ownTheme && value().theme === theme}
                onClick={() => appearance.update({ theme, ownTheme: null })}
              >
                <span class={`theme-preview ${theme}`} aria-hidden="true">
                  <span class="theme-preview-side" />
                  <span class="theme-preview-main">
                    <span class="theme-preview-line" />
                    <span class="theme-preview-line long" />
                    <span class="theme-preview-dot" />
                  </span>
                </span>
                <span class="theme-name">{THEME_LABELS[theme]}</span>
              </button>
            )}
          </For>
          <For each={ownThemes()}>
            {(own) => (
              <button
                type="button"
                role="radio"
                class="theme-card"
                aria-checked={isOwnTheme(own)}
                aria-description={`From ${own.from}`}
                data-tip={`From ${own.from}`}
                onClick={() => appearance.update({ ownTheme: own.theme })}
              >
                <span class="theme-preview own" style={own.theme.variables} aria-hidden="true">
                  <span class="theme-preview-side" />
                  <span class="theme-preview-main">
                    <span class="theme-preview-line" />
                    <span class="theme-preview-line long" />
                    <span class="theme-preview-dot" />
                  </span>
                </span>
                <span class="theme-name">{own.title}</span>
              </button>
            )}
          </For>
        </div>
      </Show>
      <SettingRow query={props.query} label="Zoom" description="Scales the whole window">
        <span class="zoom-slider">
          <span aria-hidden="true">A</span>
          <input
            type="range"
            min="0"
            max={ZOOM_LEVELS.length - 1}
            step="1"
            value={zoomIndex()}
            aria-label="Zoom"
            aria-valuetext={percent()}
            style={{ "--fill": `${(zoomIndex() / (ZOOM_LEVELS.length - 1)) * 100}%` }}
            onInput={(e) => setDraft(e.currentTarget.valueAsNumber)}
            onChange={(e) => {
              appearance.update({ zoom: ZOOM_LEVELS[e.currentTarget.valueAsNumber] });
              setDraft(null);
            }}
          />
          <span class="zoom-slider-large" aria-hidden="true">
            A
          </span>
          <span class="zoom-slider-value" aria-hidden="true">
            {percent()}
          </span>
        </span>
      </SettingRow>
      <SettingRow
        query={props.query}
        label="Reduce motion"
        description="Replaces movement with fades; spinners become still"
      >
        <Switch
          label="Reduce motion"
          checked={value().reduceMotion}
          onChange={(reduceMotion) => appearance.update({ reduceMotion })}
        />
      </SettingRow>
      <SettingRow query={props.query} label="Code font" description="Used for code, diffs and tool output">
        <span class="settings-select">
          <SelectMenu
            label="Code font"
            value={value().codeFont}
            text={value().codeFont}
            below
            options={CODE_FONTS.map((font) => ({ value: font, label: font }))}
            onSelect={(codeFont) => appearance.update({ codeFont })}
          />
        </span>
      </SettingRow>
      <Show when={fileIconSets().length}>
        <SettingRow query={props.query} label="File icons" description="Shown in Files, changes and mentions">
          <span class="settings-select">
            <SelectMenu
              label="File icons"
              value={fileIcons()?.key ?? ""}
              text={fileIcons()?.title ?? "Tenhand"}
              below
              options={[
                { value: "", label: "Tenhand" },
                ...fileIconSets().map(({ key, title, from }) => ({
                  value: key,
                  label: title,
                  detail: from === title ? undefined : `From ${from}`,
                })),
              ]}
              onSelect={(key) => appearance.update({ fileIcons: key || null })}
            />
          </span>
        </SettingRow>
      </Show>
      <Show when={!value().ownTheme}>
        <SettingRow query={props.query} label="Accent" description="Brass marks only what needs you and keyboard focus">
          <span class="accent-swatch">
            <span class="accent-dot" aria-hidden="true" />
            Brass
          </span>
        </SettingRow>
      </Show>
    </>
  );
}
