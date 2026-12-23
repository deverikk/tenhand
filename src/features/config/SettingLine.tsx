import type { JSX } from "solid-js";

export function SettingLine(props: { label: string; note: string; tip?: string; children: JSX.Element }) {
  return (
    <div class="config-set">
      <span data-tip={props.tip}>
        {props.label}
        <span class="config-hint">{props.note}</span>
      </span>
      {props.children}
    </div>
  );
}
