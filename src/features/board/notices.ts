import type { SessionPhase } from "../session";
import type { Card } from "./cards";
import { planSteps } from "../session/plan";
import type { CheckResult } from "./gate";

import type { Notice } from "../notifications/notice";
type PlanPhase = Extract<SessionPhase, { kind: "plan" }>;

const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
const open = (sessionId: string) => ({ command: "board.openSession", args: { sessionId } });

export function planReady(card: Card, sessionId: string, asking: PlanPhase): Notice {
  const steps = planSteps(asking.plan).length;
  return {
    sessionId,
    kind: "permission",
    title: "Plan ready",
    body: steps ? `${card.title} · ${count(steps, "step")}` : card.title,
    urgent: true,
    open: open(sessionId),
    actions: [
      { label: "Approve plan", command: "board.approvePlan", args: { sessionId } },
      { label: "Open", ...open(sessionId) },
    ],
  };
}

export function checksFailed(card: Card, sessionId: string, failed: CheckResult[]): Notice {
  return {
    sessionId,
    kind: "failed",
    title: "Checks failed",
    body: `${card.title} · ${failed.map((check) => check.name).join(", ")}`,
    urgent: true,
    open: open(sessionId),
    actions: [
      { label: "Fix with agent", command: "board.fixChecks", args: { sessionId } },
      { label: "Open", ...open(sessionId) },
    ],
  };
}

export function readyForReview(card: Card, sessionId: string, checksPassed: boolean): Notice {
  const files = card.filesChanged === null ? "" : count(card.filesChanged, "file");
  const detail = [files, checksPassed ? "checks passed" : ""].filter(Boolean).join(", ");
  return {
    sessionId,
    kind: "finished",
    title: "Ready for review",
    body: detail ? `${card.title} · ${detail}` : card.title,
    urgent: false,
    open: open(sessionId),
    actions: [{ label: "Review", ...open(sessionId) }],
  };
}
