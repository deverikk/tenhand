const DENIED = "The user denied this";
const REPLAN = "The user wants changes to the plan";
const SAID = " and said:\n";
const CHANGES = ":\n";

/** What Claude reads in place of the step's result when you say no. */
export function denialMessage(toolName: string, reason?: string): string {
  const words = reason?.trim();
  if (toolName === "ExitPlanMode") {
    return words ? `${REPLAN}${CHANGES}${words}` : `${REPLAN} but didn't say which. Ask what to change.`;
  }
  return words ? `${DENIED}${SAID}${words}` : `${DENIED}. Don't try it another way. Ask what they want instead.`;
}

export interface Denial {
  reason: string;
}

export function readDenial(result: string | undefined): Denial | null {
  for (const [start, before] of [
    [DENIED, SAID],
    [REPLAN, CHANGES],
  ]) {
    if (!result?.startsWith(start)) continue;
    const rest = result.slice(start.length);
    return { reason: rest.startsWith(before) ? rest.slice(before.length) : "" };
  }
  return null;
}
