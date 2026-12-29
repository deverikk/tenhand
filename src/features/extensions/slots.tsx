import { For, Show } from "solid-js";
import type { Row, Status } from "./calls";
import "./Extensions.css";

export function SidebarSection(props: { title: string; from: string; rows(): Row[]; onChoose?(row: Row): void }) {
  return (
    <section class="extension-section" aria-label={props.title}>
      <h2>
        {props.title}
        <Show when={props.from !== props.title}>
          <span>{props.from}</span>
        </Show>
      </h2>
      <Show when={props.rows().length} fallback={<p class="extension-muted">Nothing here yet</p>}>
        <ul>
          <For each={props.rows()}>
            {(row) => (
              <li>
                <button type="button" disabled={!props.onChoose} onClick={() => props.onChoose?.(row)}>
                  <span>{row.title}</span>
                  <Show when={row.note}>
                    <small>{row.note}</small>
                  </Show>
                </button>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </section>
  );
}

export function StatusItem(props: { from: string; status(): Status | null; onChoose(command: string): void }) {
  return (
    <Show when={props.status()}>
      {(status) => (
        <button
          type="button"
          class="extension-status"
          data-tip={[status().tip, props.from].filter(Boolean).join(" · ")}
          disabled={!status().command}
          onClick={() => props.onChoose(status().command!)}
        >
          {status().text}
        </button>
      )}
    </Show>
  );
}
