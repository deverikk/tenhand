import type { SessionPhase } from "../session";

export type ClosingFrom = "window" | "tray";

export const ON_CLOSE = ["ask", "tray", "quit"] as const;
export type OnClose = (typeof ON_CLOSE)[number];

export const ON_CLOSE_LABELS: Record<OnClose, string> = {
  ask: "Ask if agents are working",
  tray: "Always keep running in the tray",
  quit: "Always stop agents and quit",
};

export interface ClosingSettings {
  onClose: OnClose;
  trayExplained: boolean;
}

export function parseClosing(raw: string | null): ClosingSettings {
  let stored: Partial<ClosingSettings> = {};
  try {
    stored = JSON.parse(raw ?? "{}") ?? {};
  } catch {
    // A damaged value falls back to the defaults.
  }
  return {
    onClose: ON_CLOSE.includes(stored.onClose as OnClose) ? (stored.onClose as OnClose) : "ask",
    trayExplained: stored.trayExplained === true,
  };
}

/** Quit in the tray means quit, so it never hides the window it was asked from. */
export function closingStep(from: ClosingFrom, onClose: OnClose, working: number): OnClose {
  if (from === "window" && onClose === "tray") return "tray";
  if (!working || onClose === "quit") return "quit";
  return "ask";
}

const WORKING = new Set<SessionPhase["kind"]>(["starting", "running", "permission", "question", "plan"]);

export const isWorking = (phase: SessionPhase | null) =>
  !!phase && WORKING.has(phase.kind) && !(phase.kind === "running" && phase.sleeping);

export interface WorkingItem {
  title: string;
  place: string;
  needsYou: boolean;
}

export const workingTitle = (count: number) =>
  count === 1 ? "1 agent is still working" : `${count} agents are still working`;

export const workingBody = (count: number) =>
  count === 1
    ? "Tenhand can keep it going in the tray, by the clock. If you quit, it stops. The changes it made so far are kept."
    : "Tenhand can keep them going in the tray, by the clock. If you quit, they stop. The changes they made so far are kept.";

export function trayToast(count: number): string {
  if (!count) return "Find it by the clock.";
  return `${count === 1 ? "1 agent is" : `${count} agents are`} working. Find it by the clock.`;
}
