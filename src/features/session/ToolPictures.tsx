import { invoke } from "@tauri-apps/api/core";
import { createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { CopyButton } from "./CopyButton";
import {
  canShow,
  extensionOf,
  pictureBytes,
  pictureId,
  pictureSize,
  pictureUrl,
  whyNotShown,
  type Picture,
  type PlacedPicture,
} from "./pictures";
import type { ToolCall } from "./ToolCard";
import "./ToolPictures.css";

const MAX_HEIGHT = 240;

const blobOf = (picture: Picture) => new Blob([pictureBytes(picture.data)], { type: picture.type });

// The clipboard takes only PNG.
async function asPng(picture: Picture): Promise<Blob> {
  if (picture.type === "image/png") return blobOf(picture);
  const bitmap = await createImageBitmap(blobOf(picture));
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
  bitmap.close();
  return canvas.convertToBlob({ type: "image/png" });
}

const copyPicture = (picture: Picture) =>
  navigator.clipboard.write([new ClipboardItem({ "image/png": asPng(picture) })]);

function SaveButton(props: { picture: Picture; label: string }) {
  const [problem, setProblem] = createSignal("");
  const save = () => {
    setProblem("");
    // Headers carry plain letters only.
    const name = props.label.replace(/[^\x20-\x7e]+/g, "-");
    invoke("save_picture", pictureBytes(props.picture.data), {
      headers: { name, extension: extensionOf(props.picture.type) },
    }).catch((error) => setProblem(String(error)));
  };
  return (
    <>
      <Show when={problem()}>
        <span class="picture-problem" role="alert">
          {problem()}
        </span>
      </Show>
      <button type="button" class="link-card-button quiet" onClick={save}>
        Save as…
      </button>
    </>
  );
}

export function PictureActions(props: { picture: Picture; label: string }) {
  return (
    <>
      <CopyButton copy={() => copyPicture(props.picture)} />
      <SaveButton picture={props.picture} label={props.label} />
    </>
  );
}

function Shown(props: { picture: Picture; label: string; alone: boolean; onEnlarge(): void }) {
  const [broken, setBroken] = createSignal(false);
  const size = createMemo(() => pictureSize(props.picture));
  // Sized before it is drawn, so the chat doesn't jump when it appears.
  const room = () => {
    const known = size();
    if (!known) return { height: `${MAX_HEIGHT}px` };
    const width = Math.min(known.width, (MAX_HEIGHT * known.width) / known.height);
    const ratio = `${known.width} / ${known.height}`;
    return props.alone ? { width: `min(100%, ${width}px)`, "aspect-ratio": ratio } : { "aspect-ratio": ratio };
  };
  return (
    <Show
      when={canShow(props.picture) && !broken()}
      fallback={
        <div class="picture-missing">
          <span>{whyNotShown(props.picture)}</span>
          <SaveButton picture={props.picture} label={props.label} />
        </div>
      }
    >
      <button
        type="button"
        class="picture"
        style={room()}
        aria-label={`Enlarge ${props.label}`}
        onClick={() => props.onEnlarge()}
      >
        <img src={pictureUrl(props.picture)} alt="" decoding="async" onError={() => setBroken(true)} />
      </button>
    </Show>
  );
}

export function ToolPictures(props: { tool: ToolCall; label: string; onEnlarge(id: string): void }) {
  const pictures = () => props.tool.pictures ?? [];
  return (
    <div class="pictures" classList={{ several: pictures().length > 1 }}>
      <For each={pictures()}>
        {(picture, index) => (
          <Shown
            picture={picture}
            label={props.label}
            alone={pictures().length === 1}
            onEnlarge={() => props.onEnlarge(pictureId(props.tool, index()))}
          />
        )}
      </For>
    </div>
  );
}

/** One picture large, with arrows through every other in the session. */
export function PictureViewer(props: {
  pictures: PlacedPicture[];
  shown: string;
  onShow(id: string): void;
  onClose(): void;
}) {
  let dialog!: HTMLDivElement;
  const returnTo = document.activeElement as HTMLElement | null;
  const at = () =>
    Math.max(
      0,
      props.pictures.findIndex((picture) => picture.id === props.shown),
    );
  const picture = createMemo(() => props.pictures[at()]);
  const step = (by: number) => {
    const next = props.pictures[at() + by];
    if (next) props.onShow(next.id);
  };
  onMount(() => dialog.focus());
  onCleanup(() => returnTo?.isConnected && returnTo.focus());

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "ArrowLeft") step(-1);
    else if (e.key === "ArrowRight") step(1);
    else if (e.key === "Escape") props.onClose();
    else if (e.key === "Tab") {
      const buttons = [...dialog.querySelectorAll<HTMLElement>("button:not(:disabled)")];
      const index = buttons.indexOf(document.activeElement as HTMLElement);
      const next = index < 0 && e.shiftKey ? -1 : index + (e.shiftKey ? -1 : 1);
      buttons.at(next % buttons.length)?.focus();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <Portal>
      <div class="viewer" role="dialog" aria-modal="true" aria-label="Picture" onKeyDown={onKeyDown}>
        <div class="viewer-scrim" onClick={() => props.onClose()} />
        <Show when={picture()}>
          {(shown) => (
            <div class="viewer-box" ref={dialog} tabIndex={-1}>
              <div class="viewer-bar">
                <b>{shown().label}</b>
                <span class="viewer-count" role="status">
                  {at() + 1} of {props.pictures.length}
                </span>
                <PictureActions picture={shown()} label={shown().label} />
                <button
                  type="button"
                  class="link-card-button quiet"
                  aria-label="Close"
                  data-tip="Close [Esc]"
                  onClick={() => props.onClose()}
                >
                  <svg viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
                  </svg>
                </button>
              </div>
              <div class="viewer-stage">
                <img src={pictureUrl(shown())} alt={shown().label} />
                <Show when={props.pictures.length > 1}>
                  <button
                    type="button"
                    class="viewer-arrow previous"
                    aria-label="Previous picture"
                    disabled={at() === 0}
                    onClick={() => step(-1)}
                  >
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <path d="M10 4L6 8l4 4" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    class="viewer-arrow next"
                    aria-label="Next picture"
                    disabled={at() === props.pictures.length - 1}
                    onClick={() => step(1)}
                  >
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <path d="M6 4l4 4-4 4" />
                    </svg>
                  </button>
                </Show>
              </div>
            </div>
          )}
        </Show>
      </div>
    </Portal>
  );
}
