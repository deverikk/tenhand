import { Show } from "solid-js";
import { shortcutOf } from "../../core";
import { palette } from "./CommandPalette";
import { keyLabel } from "./match";
import "./PaletteSearch.css";

export function PaletteSearch() {
  return (
    <button
      type="button"
      class="palette-search-button"
      aria-haspopup="dialog"
      aria-expanded={palette.open()}
      onClick={palette.toggle}
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M7 11.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zM10.5 10.5 13.5 13.5" />
      </svg>
      <span class="palette-search-label">Search or run a command</span>
      <Show when={shortcutOf("palette.toggle")}>{(binding) => <kbd>{keyLabel(binding())}</kbd>}</Show>
    </button>
  );
}
