import { createSignal } from "solid-js";
import type { SessionPhase, SessionSummary } from "../session";
import { columnFor, type ColumnId } from "./columns";

/** The session the Move to board dialog is open for. */
export const [movingSession, setMovingSession] = createSignal<SessionSummary | null>(null);

/** Where a session's card belongs; one that isn't open only has how its last run ended. */
export const columnForSession = (
  phase: SessionPhase | null,
  session: Pick<SessionSummary, "outcome" | "limitReached">,
) => columnFor(phase) ?? (session.outcome === "completed" && !session.limitReached ? "review" : "needs-you");

// Finished work passes the checks on its way to Review, so its card waits for them in Running.
export const landsIn = (column: ColumnId): ColumnId => (column === "review" ? "running" : column);
