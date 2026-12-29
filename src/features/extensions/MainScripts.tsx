import { For, Show } from "solid-js";
import { nameOf } from "./extensions";
import { Frame } from "./ExtensionPane";
import { allInstances } from "./running";

export function MainScripts() {
  return (
    <div class="extension-scripts" aria-hidden="true" inert>
      <For each={allInstances()}>
        {(instance) => (
          <Show when={instance.extension.manifest.main}>
            <Frame instance={instance} pane={null} page="~/main" title={nameOf(instance.extension)} />
          </Show>
        )}
      </For>
    </div>
  );
}
