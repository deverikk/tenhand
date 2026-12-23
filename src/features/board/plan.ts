import { executeCommand, workspace } from "../../core";
import type { SessionPhase } from "../session";
import { board, type Card } from "./cards";
import { openCard } from "./openCard";

type PlanPhase = Extract<SessionPhase, { kind: "plan" }>;

/** Lets the agent go ahead with the plan, as written or as you changed it, out of plan mode. */
export async function approvePlan(card: Card, asking: PlanPhase, plan = asking.plan) {
  const sessionId = card.sessionId;
  if (!sessionId) return;
  await executeCommand("session.setMode", { sessionId, mode: card.permissionMode ?? "default" });
  await executeCommand("session.respondPermission", {
    sessionId,
    requestId: asking.requestId,
    decision: "allow",
    input: { ...asking.input, plan },
  });
  await board.keepPlan(sessionId, plan);
}

/** Keeps the agent planning, with what you want changed. */
export const sendBackPlan = (card: Card, asking: PlanPhase, reason: string) =>
  executeCommand("session.respondPermission", {
    sessionId: card.sessionId,
    requestId: asking.requestId,
    decision: "deny",
    reason,
  });

export async function editPlan(card: Card) {
  await openCard(card);
  workspace.open("plan", { tabWith: "chat" });
}
