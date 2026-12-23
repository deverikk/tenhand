import { onCleanup, Show } from "solid-js";
import { executeCommand } from "../../core";
import { createDrop } from "../session/fileDrop";
import { adding } from "./adding";
import { configView } from "./configView";
import { FolderIcon } from "./icons";
import { InstructionsPage } from "./InstructionsPage";
import { SkillsPage } from "./SkillsPage";
import "../session/DropOverlay.css";

export function ConfigPage() {
  let page!: HTMLDivElement;
  onCleanup(adding.close);
  const dropping = createDrop({
    folderTarget: () => undefined,
    takesFolder: () => false,
    onFolder: () => {},
    fileTarget: () => page,
    takesFiles: () => true,
    onFiles(dropped) {
      configView.set("skills");
      adding.set({ kind: "link", dropped });
    },
    areFolders: (paths) => executeCommand<boolean[]>("session.foldersExist", { paths }),
  });
  const names = () => {
    const now = dropping();
    return now?.kind === "files" ? now.paths.map((path) => path.split(/[\\/]/).pop()).join(", ") : "";
  };

  return (
    <div class="config-root" ref={page}>
      <Show when={configView.get() === "skills"} fallback={<InstructionsPage />}>
        <SkillsPage />
      </Show>
      <Show when={dropping()}>
        <div class="file-drop config-drop" aria-live="polite">
          <FolderIcon />
          <b>Drop to look inside</b>
          <span>{names()}</span>
        </div>
      </Show>
    </div>
  );
}
