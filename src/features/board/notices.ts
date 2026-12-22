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

/** Good news from an agent you didn't start, so it makes no sound. */
export function startedByItself(card: Card, sessionId: string, project: string, blocker: string): Notice {
  return {
    sessionId,
    kind: "finished",
    title: `${card.title} started`,
    body: `${project} · ${blocker} is done, so it could begin`,
    urgent: false,
    silent: true,
    open: open(sessionId),
    actions: [
      { label: "Open", ...open(sessionId) },
      { label: "Stop", command: "board.stopCard", args: { sessionId } },
    ],
  };
}

export function couldntStart(card: Card, path: string, project: string, reason: string): Notice {
  const show = { command: "board.showProject", args: { path } };
  return {
    sessionId: null,
    kind: "failed",
    title: `${card.title} couldn't start`,
    body: `${project} · ${reason}`,
    urgent: true,
    open: show,
    actions: [
      { label: "Try again", command: "board.retryStart", args: { path, cardId: card.id } },
      { label: "Open", ...show },
    ],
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
