import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import { createResource, createRoot, createSignal, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { exitDialog } from "../../ui/motion";
import { pictureUrl } from "./preparePicture";
import type { Attachment } from "./protocol";
import "../../ui/Confirm.css";
import "./AttachmentViewer.css";

interface Shown {
  tiles: readonly Attachment[];
  index: number;
  /** Only while the message isn't sent; saving a copy takes its place after that. */
  onRemove?(index: number): void;
}

export const viewer = createRoot(() => {
  const [shown, setShown] = createSignal<Shown | null>(null);
  return { shown, show: (next: Shown) => setShown(next), close: () => setShown(null) };
});

const icon = (d: string) => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d={d} />
  </svg>
);

function Viewer(props: { shown: Shown }) {
  let dialog!: HTMLDivElement;
  const returnTo = document.activeElement as HTMLElement | null;
  const [index, setIndex] = createSignal(props.shown.index);
  const [error, setError] = createSignal("");
  const tile = () => props.shown.tiles[index()];
  const count = () => props.shown.tiles.length;
  const [content] = createResource(tile, ({ kind, path }) =>
    (kind === "image" ? pictureUrl(path) : invoke<string>("read_pasted_text", { path })).catch(() => null),
  );

  const close = () => {
    viewer.close();
    if (returnTo?.isConnected) returnTo.focus();
  };
  const go = (by: number) => {
    setError("");
    setIndex((index() + by + count()) % count());
  };
  const saveAs = async () => {
    const { path, name } = tile();
    setError("");
    try {
      const target = await save({ defaultPath: tile().kind === "text" ? `${name}.txt` : name });
      if (target) await invoke("save_attachment_as", { path, target });
    } catch (error) {
      setError(String(error));
    }
  };

  onMount(() => dialog.focus());
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") close();
    else if (e.key === "ArrowLeft" && count() > 1) go(-1);
    else if (e.key === "ArrowRight" && count() > 1) go(1);
    else if (e.key === "Tab") {
      const buttons = [...dialog.querySelectorAll<HTMLElement>("button")];
      const at = buttons.indexOf(document.activeElement as HTMLElement);
      buttons[(at + (e.shiftKey ? -1 : 1) + buttons.length) % buttons.length]?.focus();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div class="confirm-layer" ref={exitDialog} onKeyDown={onKeyDown}>
      <div class="confirm-scrim" onPointerDown={close} />
      <div
        class="attachment-viewer"
        role="dialog"
        aria-modal="true"
        aria-label={tile().name}
        tabIndex={-1}
        ref={dialog}
      >
        <div class="viewer-head">
          <b>{tile().name}</b>
          <span>{tile().about}</span>
          <button type="button" class="viewer-icon" aria-label="Close" onClick={close}>
            {icon("M4.5 4.5l7 7m0-7l-7 7")}
          </button>
        </div>
        <div class="viewer-body">
          <Show when={content()} fallback={<Show when={!content.loading}>{<p>Not on this computer any more</p>}</Show>}>
            {(value) => (
              <Show when={tile().kind === "image"} fallback={<pre>{value()}</pre>}>
                <img src={value()} alt={tile().name} />
              </Show>
            )}
          </Show>
        </div>
        <div class="viewer-foot">
          <Show when={count() > 1}>
            <button type="button" class="viewer-icon" aria-label="Previous" onClick={() => go(-1)}>
              {icon("M10 4L6 8l4 4")}
            </button>
            <span>
              {index() + 1} of {count()}
            </span>
            <button type="button" class="viewer-icon" aria-label="Next" onClick={() => go(1)}>
              {icon("M6 4l4 4-4 4")}
            </button>
          </Show>
          <span class="viewer-error" role="alert">
            {error()}
          </span>
          <Show
            when={props.shown.onRemove}
            fallback={
              <Show when={content()}>
                <button type="button" class="viewer-button" onClick={() => void saveAs()}>
                  Save as…
                </button>
              </Show>
            }
          >
            <button
              type="button"
              class="viewer-button danger"
              onClick={() => {
                props.shown.onRemove!(index());
                close();
              }}
            >
              Remove
            </button>
          </Show>
        </div>
      </div>
    </div>
  );
}

/** An attachment shown large over the window. */
export function AttachmentViewer() {
  return (
    <Show when={viewer.shown()} keyed>
      {(shown) => (
        <Portal>
          <Viewer shown={shown} />
        </Portal>
      )}
    </Show>
  );
}
