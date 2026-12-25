import { getCurrentWebview } from "@tauri-apps/api/webview";
import { createSignal, onCleanup, onMount } from "solid-js";

interface DropOptions {
  /** Where one folder can be dropped to work in it. */
  folderTarget(): HTMLElement | undefined;
  takesFolder(): boolean;
  onFolder(path: string): void;
  /** Where files, and folders that aren't worked in, can be dropped. */
  fileTarget(): HTMLElement | undefined;
  takesFiles(): boolean;
  onFiles(paths: string[]): void;
  areFolders(paths: string[]): Promise<boolean[]>;
}

export type Dragged = { kind: "folder"; path: string } | { kind: "files"; paths: string[]; folders: string[] };

// The webview gets dropped paths only through Tauri's drag events, not the DOM ones.
export function createDrop(options: DropOptions) {
  const [hovering, setHovering] = createSignal<Dragged | null>(null);

  const isOver = (target: HTMLElement | undefined, { x, y }: { x: number; y: number }) => {
    const dialog = document.querySelector("[aria-modal=true]");
    if (!target || (dialog && !dialog.contains(target))) return false;
    const box = target.getBoundingClientRect();
    const [left, top] = [x / devicePixelRatio, y / devicePixelRatio];
    return left >= box.left && left <= box.right && top >= box.top && top <= box.bottom;
  };

  onMount(() => {
    let dragged: Dragged | null = null;
    const over = (position: { x: number; y: number }) => {
      const target = dragged?.kind === "folder" ? options.folderTarget() : options.fileTarget();
      return dragged && isOver(target, position) ? dragged : null;
    };
    const look = async (paths: string[]): Promise<Dragged | null> => {
      const folder = await options.areFolders(paths);
      if (paths.length === 1 && folder[0] && options.takesFolder()) return { kind: "folder", path: paths[0] };
      if (!paths.length || !options.takesFiles()) return null;
      return { kind: "files", paths, folders: paths.filter((_, index) => folder[index]) };
    };
    // A quick drop can come before the folders are checked.
    let looking: Promise<Dragged | null> = Promise.resolve(null);
    const stopListening = getCurrentWebview().onDragDropEvent(async ({ payload }) => {
      if (payload.type === "enter") {
        dragged = null;
        looking = look(payload.paths).catch(() => null);
        dragged = await looking;
        setHovering(over(payload.position));
      } else if (payload.type === "over") {
        setHovering(over(payload.position));
      } else {
        const last = looking;
        looking = Promise.resolve(null);
        dragged = payload.type === "drop" ? await last : null;
        const dropped = payload.type === "drop" ? over(payload.position) : null;
        dragged = null;
        setHovering(null);
        if (dropped?.kind === "folder") options.onFolder(dropped.path);
        else if (dropped) options.onFiles(dropped.paths);
      }
    });
    onCleanup(() => void stopListening.then((stop) => stop()));
  });

  return hovering;
}
