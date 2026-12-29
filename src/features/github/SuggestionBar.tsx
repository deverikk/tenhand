import { Match, Show, Switch } from "solid-js";
import { Spinner } from "../../ui/Spinner";
import { Strip } from "../../ui/Strip";
import { CheckMarkIcon } from "./icons";
import { fromWhom, suggestionCount } from "./suggestions";
import type { Suggestions } from "./suggestionStore";
import "./Suggestion.css";

const commits = (count: number) => `${count} ${count === 1 ? "commit" : "commits"}`;

export function SuggestionBar(props: { store: Suggestions; canApply: boolean }) {
  const waiting = () => props.store.here();
  const busy = () => props.store.doing() !== null;
  const count = () => waiting()?.commits.reduce((sum, commit) => sum + commit.keys.length, 0) ?? 0;
  const others = () => Math.max(0, (waiting()?.unpushed ?? 0) - (waiting()?.commits.length ?? 0));
  return (
    <Show when={props.store.trouble() || waiting() || (props.canApply && props.store.picks().length)}>
      <div class="sg-bar">
        <Show when={props.store.trouble()}>
          {(problem) => <Strip failed title={problem().title} body={problem().body} onDismiss={props.store.forget} />}
        </Show>
        <Show when={props.canApply && props.store.picks().length}>
          <Strip
            title={`${suggestionCount(props.store.picks().length)} picked`}
            body={fromWhom(props.store.picks())}
            icon={props.store.doing() === "apply" ? <Spinner /> : <CheckMarkIcon />}
          >
            <button type="button" class="strip-button quiet" disabled={busy()} onClick={props.store.clear}>
              Clear
            </button>
            <button
              type="button"
              class="strip-button primary"
              disabled={busy()}
              onClick={() => void props.store.apply(props.store.picks())}
            >
              {props.store.picks().length === 1 ? "Apply" : "Apply together"}
            </button>
          </Strip>
        </Show>
        <Show when={waiting()}>
          {(here) => (
            <Strip
              title={`Applied ${suggestionCount(count())}`}
              body={
                <Switch
                  fallback={`${commits(here().commits.length)}, not pushed yet${others() ? ` · Pushing also sends ${others()} other ${others() === 1 ? "commit" : "commits"} from ${here().branch}` : ""}`}
                >
                  <Match when={props.store.doing() === "push"}>Pushing</Match>
                  <Match when={props.store.doing() === "undo"}>Undoing</Match>
                </Switch>
              }
              icon={props.store.doing() === "push" ? <Spinner /> : <CheckMarkIcon />}
              onDismiss={props.store.letGo}
            >
              <button
                type="button"
                class="strip-button quiet"
                disabled={busy()}
                onClick={() => void props.store.undo()}
              >
                Undo
              </button>
              <button type="button" class="strip-button" disabled={busy()} onClick={() => void props.store.push()}>
                Push
              </button>
            </Strip>
          )}
        </Show>
      </div>
    </Show>
  );
}
