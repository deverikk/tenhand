import { invoke } from "@tauri-apps/api/core";
import { executeCommand, storedSettings } from "../../core";
import { editorName, parseEditor, problemOf, type EditorChoice, type EditorProblem, type Opened } from "./editor";

export const editorSettings = storedSettings("tenhand.editor", parseEditor);

export const editorAction = () => {
  const { editor } = editorSettings.value();
  return editor.kind === "default" ? "Open in editor" : `Open in ${editorName(editor)}`;
};

interface Place {
  path: string;
  line?: number | null;
  remembered?: string | null;
}

export async function openWith(editor: EditorChoice, place: Place): Promise<EditorProblem | null> {
  const { path, line = null, remembered = null } = place;
  return problemOf(await invoke<Opened>("open_in_editor", { path, line, remembered, editor }), editor, path);
}

/** Opens a file for editing, or says why it didn't. */
export const openInEditor = (place: Place, useDefault = false) =>
  openWith(useDefault ? { kind: "default" } : editorSettings.value().editor, place);

export const chooseEditor = () =>
  void executeCommand("settings.open", { section: "general" }).catch((error) =>
    console.error("[editor] could not open the settings", error),
  );
