import { Channel, invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { createSignal, onCleanup, onMount, Show } from "solid-js";
import { SessionMenu, type MenuAction } from "./features/session";
import { pageActions, type Clicked } from "./pageActions";

const report = (what: string) => (error: unknown) => console.error(`[menu] could not ${what}`, error);

async function copyPicture(picture: HTMLImageElement) {
  const canvas = new OffscreenCanvas(picture.naturalWidth, picture.naturalHeight);
  canvas.getContext("2d")!.drawImage(picture, 0, 0);
  await navigator.clipboard.write([new ClipboardItem({ "image/png": canvas.convertToBlob({ type: "image/png" }) })]);
}

/** The menu for whatever has none of its own: text, fields, links and pictures. */
export function PageMenu() {
  const [menu, setMenu] = createSignal<{ at: { x: number; y: number }; actions: MenuAction[]; back(): void }>();

  onMount(() => {
    // Only the page's own right-clicks reach it; the ones in a frame come from WebView2 alone.
    let here: { x: number; y: number; on: EventTarget | null } | null = null;
    const clicked = (e: MouseEvent) => {
      here = e.defaultPrevented ? null : { x: e.clientX, y: e.clientY, on: e.target };
    };
    addEventListener("contextmenu", clicked);
    onCleanup(() => removeEventListener("contextmenu", clicked));

    const onClick = new Channel<Clicked>((target) => {
      const at = here ?? { x: target.x / devicePixelRatio, y: target.y / devicePixelRatio };
      const picture = here?.on instanceof HTMLImageElement ? here.on : null;
      here = null;
      const focused = document.activeElement as HTMLElement | null;
      const selection = getSelection();
      const range = !target.editable && selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
      const back = () => {
        focused?.focus({ preventScroll: true });
        if (!range) return;
        selection!.removeAllRanges();
        selection!.addRange(range);
      };
      const actions = pageActions(target, location.origin, {
        edit: (edit) => void invoke("edit_page", { edit }).catch(report("edit")),
        openLink: (url) => void openUrl(url).catch(report("open the link")),
        copyText: (text) => void navigator.clipboard.writeText(text).catch(report("copy the link")),
        copyPicture: picture ? () => void copyPicture(picture).catch(report("copy the picture")) : undefined,
      });
      setMenu(actions.length ? { at, actions, back } : undefined);
    });
    void invoke("watch_page_menu", { onClick }).catch(report("replace the browser's menu"));
  });

  return (
    <Show when={menu()} keyed>
      {(shown) => (
        <SessionMenu
          label="Actions"
          at={shown.at}
          actions={shown.actions}
          onClose={(refocus) => {
            setMenu(undefined);
            if (refocus) shown.back();
          }}
        />
      )}
    </Show>
  );
}
