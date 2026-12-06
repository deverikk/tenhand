import { getCurrentWebview } from "@tauri-apps/api/webview";
import { createSignal, onCleanup, onMount } from "solid-js";

interface FolderDropOptions {
  target(): HTMLElement | undefined;
  enabled(): boolean;
  isFolder(path: string): Promise<boolean>;
  onDrop(path: string): void;
}

// The webview gets dropped paths only through Tauri's drag events, not the DOM ones.
export function createFolderDrop(options: FolderDropOptions) {
  const [hovering, setHovering] = createSignal("");

  const overTarget = ({ x, y }: { x: number; y: number }) => {
    const box = options.target()?.getBoundingClientRect();
    const [left, top] = [x / devicePixelRatio, y / devicePixelRatio];
    return !!box && left >= box.left && left <= box.right && top >= box.top && top <= box.bottom;
  };

  onMount(() => {
    let candidate = "";
    const stopListening = getCurrentWebview().onDragDropEvent(async ({ payload }) => {
      if (payload.type === "enter") {
        candidate = "";
        if (payload.paths.length !== 1 || !options.enabled()) return;
        const [path] = payload.paths;
        if (await options.isFolder(path)) candidate = path;
        setHovering(candidate && overTarget(payload.position) ? candidate : "");
      } else if (payload.type === "over") {
        setHovering(candidate && overTarget(payload.position) ? candidate : "");
      } else {
        if (payload.type === "drop" && candidate && overTarget(payload.position)) options.onDrop(candidate);
        candidate = "";
        setHovering("");
      }
    });
    onCleanup(() => void stopListening.then((stop) => stop()));
  });

  return hovering;
}
