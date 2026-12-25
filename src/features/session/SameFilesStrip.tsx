import { createMemo, createResource, createSignal, Show } from "solid-js";
import { executeCommand } from "../../core";
import { Strip } from "../../ui/Strip";
import { ALL_PROJECTS, current } from "./current";
import { sessionTitle, type SessionSummary } from "./history";
import { clashesOf, clashKey, clashText } from "./sameFiles";

const [dismissed, setDismissed] = createSignal<ReadonlySet<string>>(new Set());

export const SameFilesIcon = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d="M5.5 2.5H11l2.5 2.5v6.5h-8zM5.5 5h-3v8.5h8v-2" />
  </svg>
);

/** Says that another agent is changing the same files right now. */
export function SameFilesStrip(props: { sessionId: string }) {
  const key = (clash: Parameters<typeof clashKey>[0]) => `${props.sessionId}|${clashKey(clash)}`;
  const clashes = createMemo(() => clashesOf(props.sessionId).filter((clash) => !dismissed().has(key(clash))));
  const others = createMemo(() =>
    clashes()
      .map(({ sessionId }) => sessionId)
      .join(),
  );
  const [sessions] = createResource(others, () => executeCommand<SessionSummary[]>("session.list"));
  const titleOf = (id: string) => {
    const session = sessions.latest?.find((one) => one.id === id);
    return session ? sessionTitle(session) : "Another session";
  };
  const text = () => clashText(clashes(), titleOf);
  const several = () => clashes().length > 1;
  return (
    <Show when={clashes().length && sessions.latest}>
      <Strip
        icon={<SameFilesIcon />}
        title={text().title}
        body={text().body}
        onDismiss={() => setDismissed((keys) => new Set([...keys, ...clashes().map(key)]))}
      >
        <button
          type="button"
          class="strip-button"
          onClick={() =>
            several()
              ? current.showRunning(ALL_PROJECTS)
              : void executeCommand("session.showBeside", { sessionId: clashes()[0].sessionId })
          }
        >
          {several() ? "Running now" : "Show it"}
        </button>
      </Strip>
    </Show>
  );
}
