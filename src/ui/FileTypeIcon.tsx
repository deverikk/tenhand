import { createSignal, Show, type JSX } from "solid-js";
import { fileIcons, pictureFor } from "./fileIcons";
import "./FileTypeIcon.css";

/** The picture an extension has for a file or folder, or what is inside when there is none. */
export function FileTypeIcon(props: { path: string; folder?: "open" | "closed"; children?: JSX.Element }) {
  const [failed, setFailed] = createSignal("");
  const source = () => {
    const set = fileIcons();
    const picture = set && pictureFor(set, props.path, props.folder);
    const url = picture ? set.base + picture.split("/").map(encodeURIComponent).join("/") : "";
    return url === failed() ? "" : url;
  };
  return (
    <Show when={source()} fallback={props.children}>
      {(url) => <img class="file-type-icon" src={url()} alt="" draggable={false} onError={() => setFailed(source())} />}
    </Show>
  );
}
