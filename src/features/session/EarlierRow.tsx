import { Match, Show, Switch } from "solid-js";
import { Spinner } from "../../ui/Spinner";
import type { Earlier } from "./runs";
import "./EarlierRow.css";

/** Stands above the first message that is loaded of a long chat. */
export function EarlierRow(props: { state: Earlier["state"]; onLoad(): void; ref(el: HTMLElement): void }) {
  const loading = () => props.state === "loading";
  return (
    <li class="earlier-row" ref={props.ref}>
      <Show when={props.state === "failed"}>
        <span role="alert">Couldn't load earlier messages.</span>
      </Show>
      <button type="button" aria-disabled={loading()} onClick={() => !loading() && props.onLoad()}>
        <Switch fallback="Show earlier messages">
          <Match when={loading()}>
            <Spinner />
            Loading earlier messages
          </Match>
          <Match when={props.state === "failed"}>Try again</Match>
        </Switch>
      </button>
    </li>
  );
}
