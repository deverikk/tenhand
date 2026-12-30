import { createMemo, createRoot } from "solid-js";
import { currentProject, startFolderOf } from "../session";

/** The folder Claude reads its setup from: the project's own, or the one its sessions start in. */
export const configProject = createRoot(() => ({
  folder: createMemo(() => startFolderOf(currentProject.folder()) ?? currentProject.folder()),
}));
