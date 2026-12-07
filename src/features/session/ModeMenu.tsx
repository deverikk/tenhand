import { Match, Switch } from "solid-js";
import { SelectMenu } from "../../ui/SelectMenu";
import { MODE_OPTIONS, modeLabel } from "./modes";
import type { PermissionMode, SessionMode } from "./protocol";

function ModeIcon(props: { mode: string }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <Switch fallback={<path d="M8 2l5 2v4c0 3-2.2 5-5 6-2.8-1-5-3-5-6V4z" />}>
        <Match when={props.mode === "acceptEdits"}>
          <path d="M10.5 3 13 5.5 6 12.5H3.5V10z" />
        </Match>
        <Match when={props.mode === "auto"}>
          <path d="M9 2 4 9h4l-1 5 5-7H8z" />
        </Match>
        <Match when={props.mode === "plan"}>
          <path d="M6.5 4.5h6M6.5 8h6M6.5 11.5h6M3.5 4.5h.01M3.5 8h.01M3.5 11.5h.01" />
        </Match>
      </Switch>
    </svg>
  );
}

export function ModeMenu(props: { mode: PermissionMode; onSelect(mode: SessionMode): void }) {
  return (
    <SelectMenu
      label="Permission mode"
      value={props.mode}
      text={modeLabel(props.mode)}
      options={MODE_OPTIONS.map(({ mode, label, detail }) => ({ value: mode, label, detail }))}
      changed={props.mode !== "default"}
      icon={(mode) => <ModeIcon mode={mode} />}
      onSelect={props.onSelect}
    />
  );
}
