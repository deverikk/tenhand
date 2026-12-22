import type { SessionPhase } from "../session";
import type { Card } from "./cards";
import { planSteps } from "../session/plan";
import { failedChecks, problemLine, type CheckResult } from "./checks";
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

export function checksFailed(card: Card, sessionId: string, results: CheckResult[]): Notice {
  const failed = failedChecks(results);
  return {
    sessionId,
    kind: "failed",
    title: failed.length ? "Checks failed" : "Checks ran too long",
    body: `${card.title} · ${failed.length ? failed.map((check) => check.name).join(", ") : problemLine(results)}`,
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

export function setupFailed(card: Card, sessionId: string, line: string): Notice {
  return {
    sessionId,
    kind: "failed",
    title: `${card.title} couldn't start`,
    body: line,
    urgent: true,
    open: open(sessionId),
    actions: [{ label: "Open", ...open(sessionId) }],
  };
}
