import { createRoot, createSignal } from "solid-js";
import type { ChangedFile } from "./review";

/** A file the diff pane should select once it lists it, asked for from elsewhere (the chat). */
export const diffFocus = createRoot(() => {
  const [path, setPath] = createSignal<string | null>(null);
  return { path, request: (next: string) => setPath(next), clear: () => setPath(null) };
});

// The chat's paths are relative to the session folder, which may sit below the repository root.
export const matchFocus = (files: ChangedFile[], path: string) =>
  files.find((file) => file.path === path) ?? files.find((file) => file.path.endsWith(`/${path}`));
