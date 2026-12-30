import { createEffect, For, onCleanup, Show } from "solid-js";
import { caretPlace, messageBox } from "../session";
import { extensionStore as store } from "./extensionStore";
import { nameOf } from "./extensions";
import { Frame, urlOf } from "./ExtensionPane";
import { boxNow } from "./messageBox";
import { allInstances, tellAbout, type Instance } from "./running";

/** How far above the text a page may draw. */
const REACH = 64;
const ANCHOR = "--message-box";

const draws = (instance: Instance) =>
  instance.drawing() && store.allowed(instance.extension.id, "messageBox.draw") === true;

export function MessageBoxDrawings() {
  return (
    <For each={allInstances()}>
      {(instance) => (
        <Show when={draws(instance) && instance.extension.manifest.adds.messageBox?.page}>
          {(page) => (
            <div class="message-box-drawing" style={{ "--reach": `${REACH}px` }} aria-hidden="true" inert>
              <Frame instance={instance} pane="messageBox" page={urlOf(page())} title={nameOf(instance.extension)} />
            </div>
          )}
        </Show>
      )}
    </For>
  );
}

/** Tells extensions about the message box, each only what it was allowed. */
export function followMessageBox() {
  onCleanup(
    messageBox.listen({
      changed: () => tellAbout("messageBox.read", "messageBox.changed", boxNow()),
      typed(box, change) {
        const drawing = allInstances().filter(draws);
        if (!drawing.length) return;
        const { x, y, height } = caretPlace(box);
        for (const instance of drawing) {
          instance.tell("messageBox.typed", { x, y: y + REACH, height, ...change });
        }
      },
    }),
  );
  createEffect(() => {
    const area = messageBox.active()?.area;
    if (!area) return;
    area.style.setProperty("anchor-name", ANCHOR);
    onCleanup(() => area.style.removeProperty("anchor-name"));
  });
  createEffect(() => {
    const reads = (instance: Instance) => store.allowed(instance.extension.id, "messageBox.read") === true;
    const instances = allInstances();
    messageBox.setOwnSpelling(
      instances.some((instance) => instance.extension.manifest.adds.messageBox?.spelling && reads(instance)),
    );
    for (const instance of instances) if (!reads(instance)) messageBox.unmark(instance.extension.id);
  });
}
