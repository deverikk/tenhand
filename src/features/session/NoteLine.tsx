import { Show } from "solid-js";
import { noteText, type Note } from "./notes";
import "./NoteLine.css";

export function NoteLine(props: { note: Note; all?: boolean }) {
  const failed = () => props.note.tone === "failed";
  return (
    <Show when={props.all || props.note.tone !== "detail"}>
      <div class="note" data-tone={props.note.tone} role={failed() ? "alert" : undefined}>
        <Show
          when={failed()}
          fallback={
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path
                d={
                  props.note.tone === "warning"
                    ? "M8 2.6l6 10.6H2zM8 6.6v3M8 11.4h.01"
                    : "M8 2.2a5.8 5.8 0 1 0 0 11.6a5.8 5.8 0 0 0 0-11.6zM8 7.4v3.4M8 5.1h.01"
                }
              />
            </svg>
          }
        >
          <span class="note-failed" />
        </Show>
        <div class="note-text">
          <p>
            <Show when={!failed()}>
              <b>Claude Code </b>
            </Show>
            {noteText(props.note)}
          </p>
          <Show when={props.note.more}>
            <p class="note-more">{props.note.more}</p>
          </Show>
        </div>
      </div>
    </Show>
  );
}
