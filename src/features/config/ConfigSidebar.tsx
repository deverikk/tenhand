import { currentProject, projectFor, ProjectTile } from "../session";
import { BookIcon } from "./icons";
import { instructionStore } from "./instructionStore";
import "./Config.css";

export function ConfigSidebar() {
  const project = () => projectFor(currentProject.folder());
  const count = () => instructionStore.groups().reduce((sum, { rows }) => sum + rows.length, 0);

  return (
    <nav class="config-sidebar" aria-label="Agent config">
      <div class="config-project">
        <ProjectTile project={project()} />
        <span>
          <b>{project().name}</b>
          <span>Agent config</span>
        </span>
      </div>
      <button type="button" class="config-nav" aria-current="page">
        <BookIcon />
        <span>Instructions</span>
        <span class="config-count">{count() || ""}</span>
      </button>
    </nav>
  );
}
