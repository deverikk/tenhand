import { createRoot, createSignal } from "solid-js";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";

export interface ArtifactFile {
  name: string;
  size: number;
  modified: number;
}

export interface ArtifactFolder {
  cwd: string;
  files(): ArtifactFile[];
  /** The file picked by hand, or null to follow whichever changed last. */
  picked(): string | null;
  pick(name: string | null): void;
  shown(): ArtifactFile | null;
}

const POLL_MS = 1500;

type Folder = ReturnType<typeof create>;

const folders = new Map<string, Folder>();

function create(cwd: string): ArtifactFolder & { set(files: ArtifactFile[]): void } {
  const [files, setFiles] = createSignal<ArtifactFile[]>([]);
  const [picked, pick] = createSignal<string | null>(null);
  const shown = () => {
    const all = files();
    return all.find((file) => file.name === picked()) ?? all[0] ?? null;
  };
  return {
    cwd,
    files,
    picked,
    pick,
    shown,
    set(next: ArtifactFile[]) {
      const same =
        next.length === files().length &&
        next.every((file, i) => file.name === files()[i].name && file.modified === files()[i].modified);
      if (!same) setFiles(next);
    },
  };
}

export function folderFor(cwd: string): Folder {
  let folder = folders.get(cwd);
  if (!folder) folders.set(cwd, (folder = createRoot(() => create(cwd))));
  return folder;
}

/**
 * Where an HTML artifact is served from: its own origin, so the page can load files next to it in
 * `.artifacts` but never reach Tenhand.
 */
export async function pageUrl(cwd: string, name: string) {
  const token = await invoke<string>("stage_artifacts", { cwd });
  return `${convertFileSrc("", "artifact")}${token}/${encodeURIComponent(name)}`;
}

export const readArtifact = (cwd: string, name: string, version?: number) =>
  invoke<ArrayBuffer>("read_artifact", { cwd, name, version });

/**
 * Watches one session's `.artifacts` folder and calls `changed` for files written after watching
 * began, so files that were already there don't pop the pane open.
 */
export function watchFolder(cwd: string, changed: () => void) {
  const folder = folderFor(cwd);
  let since = Date.now();
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const tick = async () => {
    try {
      const files = await invoke<ArtifactFile[]>("list_artifacts", { cwd });
      if (stopped) return;
      folder.set(files);
      const newest = files[0]?.modified ?? 0;
      if (newest > since) {
        since = newest;
        changed();
      }
    } catch (error) {
      console.error("[artifacts] could not list the folder", error);
    }
    if (!stopped) timer = setTimeout(tick, POLL_MS);
  };
  void tick();

  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
