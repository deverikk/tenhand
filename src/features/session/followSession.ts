import { createEffect, createMemo, on } from "solid-js";
import { workspaceShown } from "../../core";
import { currentProject } from "./folderState";

/** Keeps the sidebar on the project of the session in use, but only while its chat can be seen. */
export function followSession(session: {
  active: () => boolean;
  /** Null until it is known. */
  folder: () => string | null;
}) {
  // Picking a project on a full page rebuilds the chat hidden behind it, which must not take the project back.
  const shown = createMemo(() => session.active() && workspaceShown());
  const follow = (folder: string | null) => {
    if (shown() && folder !== null) currentProject.set(folder);
  };
  createEffect(on(shown, () => follow(session.folder()), { defer: true }));
  return follow;
}
