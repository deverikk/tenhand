import { createSignal, For, Show } from "solid-js";
import type { NewSession } from "./protocol";

/** The sessions Claude wants to start, each with its whole prompt, to leave some out. */
export function SessionsToStart(props: {
  sessions: NewSession[];
  kept: ReadonlySet<number>;
  disabled: boolean;
  onKeep(index: number, keep: boolean): void;
}) {
  const [open, setOpen] = createSignal<ReadonlySet<number>>(new Set());
  const toggle = (index: number) =>
    setOpen((all) => new Set(all.has(index) ? [...all].filter((other) => other !== index) : [...all, index]));
  return (
    <ul class="permission-sessions">
      <For each={props.sessions}>
        {(session, index) => (
          <li>
            <div class="permission-session">
              <Show when={props.sessions.length > 1}>
                <input
                  type="checkbox"
                  aria-label={`Start ${session.title}`}
                  checked={props.kept.has(index())}
                  disabled={props.disabled}
                  onChange={(e) => props.onKeep(index(), e.currentTarget.checked)}
                />
              </Show>
              <button type="button" aria-expanded={open().has(index())} onClick={() => toggle(index())}>
                <span>{session.title}</span>
                <Show when={session.branch}>
                  <span class="permission-tag">{session.branch}</span>
                </Show>
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M6 4l4 4-4 4" />
                </svg>
              </button>
            </div>
            <Show when={open().has(index())}>
              <p class="permission-task">{session.prompt}</p>
            </Show>
          </li>
        )}
      </For>
    </ul>
  );
}
