import { Show } from "solid-js";
import { accessOf, nameOf } from "./extensions";
import { extensionStore as store, type Request } from "./extensionStore";
import { AccessIcon, GlobeIcon } from "./icons";

export function AccessRequest(props: { request: Request; more: number }) {
  const extension = () => store.ready(props.request.extension);
  const answer = (allowed: boolean | null) =>
    void store
      .answer(props.request.extension, props.request.permission, allowed)
      .catch((error) => store.log(props.request.extension, "error", String(error)));
  return (
    <Show when={extension()}>
      {(asking) => {
        const access = () => accessOf(asking().manifest, props.request.permission);
        return (
          <div class="extension-ask" role="status">
            <span class="extension-ask-icon">{access().host ? <GlobeIcon /> : <AccessIcon />}</span>
            <div class="extension-ask-text">
              <b>
                {nameOf(asking())} wants to {access().wants}
              </b>
              <span>“{access().why}”</span>
              <div class="extension-ask-actions">
                <button type="button" class="strip-button primary" onClick={() => answer(true)}>
                  Allow
                </button>
                <button
                  type="button"
                  class="strip-button"
                  data-tip="It can ask again after a restart"
                  onClick={() => answer(null)}
                >
                  Not now
                </button>
                <button type="button" class="strip-button quiet" onClick={() => answer(false)}>
                  Don't allow
                </button>
              </div>
            </div>
            <Show when={props.more > 1}>
              <span class="extension-muted">1 of {props.more}</span>
            </Show>
          </div>
        );
      }}
    </Show>
  );
}
