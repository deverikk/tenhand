import { Show } from "solid-js";
import { Spinner } from "../../ui/Spinner";
import { Strip } from "../../ui/Strip";
import type { createConnectorTrouble } from "./connectorTrouble";

export const PlugIcon = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d="M6 2.5v3M10 2.5v3M4 5.5h8v2a4 4 0 0 1-8 0zM8 11.5v2" />
  </svg>
);

/** Says which connector Claude has to do without. */
export function ConnectorStrip(props: {
  trouble: ReturnType<typeof createConnectorTrouble>;
  busy: boolean;
  onError(message: string): void;
}) {
  const first = () => props.trouble.shown()[0];
  const more = () => props.trouble.shown().length - 1;
  return (
    <Show when={first()}>
      {(problem) => (
        <Strip
          icon={<PlugIcon />}
          title={problem().text}
          body={
            more()
              ? `Claude goes on without it and ${more()} ${more() === 1 ? "other" : "others"}`
              : "Claude goes on without it"
          }
          onDismiss={props.trouble.dismiss}
        >
          <Show
            when={problem().kind === "signIn"}
            fallback={
              <button
                type="button"
                class="strip-button"
                disabled={props.busy}
                onClick={() => void props.trouble.reconnect(problem().name)}
              >
                <Show when={props.trouble.trying() === problem().name} fallback="Reconnect">
                  <Spinner /> Connecting
                </Show>
              </button>
            }
          >
            <button
              type="button"
              class="strip-button"
              onClick={() => {
                const one = problem();
                if (one.kind === "signIn") {
                  props.trouble
                    .signIn(one)
                    .catch((reason) => props.onError(`Couldn't open the sign-in: ${String(reason)}`));
                }
              }}
            >
              Sign in
            </button>
          </Show>
        </Strip>
      )}
    </Show>
  );
}
