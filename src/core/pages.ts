import { createRoot, createSignal, type Component } from "solid-js";
import { Registry } from "./registry";

// A page takes over the whole main area, in place of the pane workspace, or sits above it as a bar.
export interface Page {
  id: string;
  title: string;
  component: Component;
  hidesSidebar?: boolean;
  // Shown in place of the sidebar sections while the page is open.
  sidebar?: Component;
  // Keeps the pane workspace on screen, under the page.
  aboveWorkspace?: boolean;
}

export const pages = new Registry<Page>("page");

// null is the pane workspace.
export const activePage = createRoot(() => {
  const [id, setId] = createSignal<string | null>(null);
  return { get: id, set: setId, showWorkspace: () => setId(null) };
});

/** Whether the pane workspace is on screen, on its own or under a page's bar. */
export const workspaceShown = () => {
  const id = activePage.get();
  return !id || !!pages.get(id)?.aboveWorkspace;
};
