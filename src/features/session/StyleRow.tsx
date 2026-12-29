import { createSignal, onMount, Show } from "solid-js";
import { SelectMenu } from "../../ui/SelectMenu";
import { matchesQuery, SettingRow } from "../../ui/SettingRow";
import { MakeStyle } from "./MakeStyle";
import { outputStyles, resolveStyle, styleLabel, stylesOf, styleSettings } from "./outputStyles";
import "./StyleRow.css";

const LABEL = "Style";
const NOTE = "How Claude writes. Each project and session can have its own";
export const STYLE_KEYWORDS = ["output style", "concise", "explanatory", "learning", "proactive", "new sessions"];

export const goneNote = (name: string) => `“${styleLabel(name)}” is gone, so Default is used`;

export function StyleRow(props: { query: string }) {
  const [making, setMaking] = createSignal(false);
  const styles = () => outputStyles.of("");
  const now = () => resolveStyle(styleSettings.value().style, styles());
  const query = () => (matchesQuery(props.query, ...STYLE_KEYWORDS) ? "" : props.query);
  // Choosing what Claude Code's own settings say goes back to following them.
  const pick = (name: string) =>
    styleSettings.update({ style: name === resolveStyle(null, styles()).name ? null : name });
  onMount(() => void outputStyles.read(""));

  return (
    <Show when={matchesQuery(query(), LABEL, NOTE)}>
      <h2 class="settings-cap">New sessions</h2>
      <SettingRow query={query()} label={LABEL} description={now().gone ? goneNote(now().gone!) : NOTE}>
        <Show when={now().gone}>
          <button type="button" class="ps-button quiet" onClick={() => styleSettings.update({ style: null })}>
            Reset
          </button>
        </Show>
        <span class="settings-select style-select">
          <SelectMenu
            label={LABEL}
            value={now().name}
            text={styleLabel(now().name)}
            below
            options={stylesOf(styles()).map(({ name, description }) => ({
              value: name,
              label: styleLabel(name),
              detail: description ?? undefined,
            }))}
            action={{ label: "Make your own…", run: () => setMaking(true) }}
            onSelect={pick}
          />
        </span>
      </SettingRow>
      <Show when={making()}>
        <MakeStyle folder="" onMade={pick} onClose={() => setMaking(false)} />
      </Show>
    </Show>
  );
}
