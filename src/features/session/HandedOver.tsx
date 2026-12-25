import { createResource, createSignal, Show } from "solid-js";
import { executeCommand } from "../../core";
import { Strip } from "../../ui/Strip";
import { handedOff } from "./handoff";
import type { SessionSummary } from "./history";
import "./HandoffDialog.css";

/** The summary a session began with, in place of its first message. */
export function HandedOver(props: {
  sessionId?: string;
  title: string;
  body: string;
  block: string;
  open: boolean;
  onToggle(): void;
}) {
  const from = () => (props.sessionId ? handedOff.from(props.sessionId) : undefined);
  return (
    <section class="handed" aria-label={`Handed off from ${props.title}`}>
      <div class="handed-head">
        <button
          type="button"
          class="handed-toggle"
          aria-label="Summary"
          aria-expanded={props.open}
          onClick={() => props.onToggle()}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M6 4l4 4-4 4" />
          </svg>
        </button>
        <span>
          Handed off from{" "}
          <Show when={from()} fallback={<b>{props.title}</b>}>
            {(id) => (
              <button
                type="button"
                class="handed-from"
                onClick={() => void executeCommand("session.show", { sessionId: id() })}
              >
                {props.title}
              </button>
            )}
          </Show>
        </span>
      </div>
      <Show when={props.open}>
        <p class="handed-body" data-block={props.block}>
          {props.body}
        </p>
      </Show>
    </section>
  );
}

const [dismissed, setDismissed] = createSignal<ReadonlySet<string>>(new Set());

/** Says in the old session that the work goes on in another one. */
export function HandedOffStrip(props: { sessionId: string }) {
  const to = () => (dismissed().has(props.sessionId) ? undefined : handedOff.of(props.sessionId)?.to);
  const [sessions] = createResource(to, () => executeCommand<SessionSummary[]>("session.list"));
  const there = () => sessions.latest?.find(({ id }) => id === to());
  return (
    <Show when={there()}>
      {(next) => (
        <Strip
          icon={
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M3 8h9M8.5 4.5 12 8l-3.5 3.5" />
            </svg>
          }
          title="This goes on in a new session"
          body="Both would change the same files"
          onDismiss={() => setDismissed((all) => new Set(all).add(props.sessionId))}
        >
          <button
            type="button"
            class="strip-button primary"
            onClick={() => void executeCommand("session.show", { sessionId: next().id })}
          >
            Open it
          </button>
        </Strip>
      )}
    </Show>
  );
}
