import { runs } from "./runs";

export { sessionFeature } from "./feature";
export { currentProject } from "./folderState";
export { projectFor } from "./projects";
export { ProjectTile } from "./ProjectSwitcher";
export { SessionMenu, type MenuAction } from "./SessionMenu";
export { hasMatch, markedParts, sessionPlace, sessionTitle, type SearchHit, type SessionSummary } from "./history";

export const sessionStatus = (id: string): "waiting" | "running" | null =>
  runs.needsYou(id) ? "waiting" : runs.running(id) ? "running" : null;
