import { Show } from "solid-js";
import { dropWords } from "./attachments";
import { PictureIcon } from "./AttachmentTiles";
import type { Dragged } from "./fileDrop";
import "./DropOverlay.css";

export function DropOverlay(props: { dragged: Dragged | null }) {
  const words = () => props.dragged?.kind === "files" && dropWords(props.dragged.paths, props.dragged.folders);
  return (
    <Show when={words()}>
      {(words) => (
        <div class="file-drop" aria-live="polite">
          <PictureIcon />
          <b>{words().title}</b>
          <span>{words().note}</span>
        </div>
      )}
    </Show>
  );
}
