import { For, Match, Show, Switch, type JSX } from "solid-js";
import { executeCommand } from "../../core";
import { noteLine, readLinked, type LinkedNote, type Segment } from "./linkedText";
import "./HandoffDialog.css";
import "./LinkedPrompt.css";
import "./WaitLine.css";

const show = (sessionId: string) =>
  void executeCommand("session.show", { sessionId }).catch((error) => console.error("[sessions]", error));

function NoteLine(props: { note: LinkedNote }) {
  return (
    <div class="compacted">
      <Show when={props.note.state !== "unstarted"} fallback={<span class="linked-lost">{noteLine(props.note)}</span>}>
        <button type="button" class="compacted-line linked-note" onClick={() => show(props.note.id)}>
          {noteLine(props.note)}
        </button>
      </Show>
    </div>
  );
}

const MessageCard = (props: { message: Extract<Segment, { kind: "message" }> }) => (
  <section class="handed" aria-label={`Message from ${props.message.title}`}>
    <div class="handed-head linked-head">
      <span>
        From{" "}
        <button type="button" class="handed-from" onClick={() => show(props.message.id)}>
          “{props.message.title}”
        </button>
      </span>
    </div>
    <p class="handed-body linked-body">{props.message.text}</p>
  </section>
);

/** A prompt with messages or notes from other sessions, which must not look like the user wrote them. */
export function LinkedPrompt(props: { text: string; block?: string; own(text: string): JSX.Element }) {
  return (
    <div class="linked-prompt" data-block={props.block}>
      <For each={readLinked(props.text)}>
        {(part) => (
          <Switch>
            <Match when={part.kind === "own" && part}>{(mine) => props.own(mine().text)}</Match>
            <Match when={part.kind === "message" && part}>{(message) => <MessageCard message={message()} />}</Match>
            <Match when={part.kind === "notes" && part}>
              {(found) => <For each={found().notes}>{(note) => <NoteLine note={note} />}</For>}
            </Match>
          </Switch>
        )}
      </For>
    </div>
  );
}
