import { runs } from "./runs";

export { sessionFeature } from "./feature";
export { hasMatch, markedParts, sessionPlace, sessionTitle, type SearchHit, type SessionSummary } from "./history";

export const sessionStatus = (id: string): "waiting" | "running" | null =>
  runs.needsYou(id) ? "waiting" : runs.running(id) ? "running" : null;
