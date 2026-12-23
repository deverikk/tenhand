import { onCleanup, Show, type Component } from "solid-js";
import { Dynamic } from "solid-js/web";
import { executeCommand } from "../../core";
import { createDrop } from "../session/fileDrop";
import { AgentsPage } from "./AgentsPage";
import { adding } from "./adding";
import { configView, type ConfigView } from "./configView";
import { ConnectorsPage } from "./ConnectorsPage";
import { FolderIcon } from "./icons";
import { HooksPage } from "./HooksPage";
import { InstructionsPage } from "./InstructionsPage";
import { PermissionsPage } from "./PermissionsPage";
import { PluginsPage } from "./PluginsPage";
import { SkillsPage } from "./SkillsPage";
import { watchFiles } from "./watching";
import "../session/DropOverlay.css";

const PAGES: Record<ConfigView, Component> = {
  instructions: InstructionsPage,
  skills: SkillsPage,
  agents: AgentsPage,
  hooks: HooksPage,
  connectors: ConnectorsPage,
  permissions: PermissionsPage,
  plugins: PluginsPage,
};

export function ConfigPage() {
  let page!: HTMLDivElement;
  onCleanup(adding.close);
  watchFiles();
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
      <Dynamic component={PAGES[configView.get()]} />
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
