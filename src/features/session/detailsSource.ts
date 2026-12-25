import { createRoot, createSignal } from "solid-js";
import type { Turn } from "./messages";
import type { ConnectorTrouble } from "./connectorTrouble";
import type { SessionContext } from "./sessionContext";
import type { WorktreePlace } from "./SessionHeader";

export interface DetailsSource {
  sessionId: string;
  title(): string;
  turns(): Turn[];
  running(): boolean;
  worktree(): WorktreePlace | null;
  worktreeGone(): boolean;
  folder(): string;
  /** Where it works: its worktree, or the project folder. */
  cwd(): string;
  context: SessionContext;
  trouble: ConnectorTrouble;
  onError(message: string): void;
  onContinue(from: { title: string; branch: string }): void;
}

/** The session the chat shows, so the pane can follow it. */
export const detailsSource = createRoot(() => {
  const [shown, setShown] = createSignal<DetailsSource | null>(null);
  return {
    shown,
    show: (source: DetailsSource) => {
      setShown(source);
      return () => void setShown((now) => (now === source ? null : now));
    },
  };
});
