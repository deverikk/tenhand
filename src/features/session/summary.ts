const BEFORE = /^This session is being continued from a previous conversation[^\n]*\n+/;
const AFTER = [
  "\nIf you need specific details from before",
  "\nContinue the conversation from where",
  "\nPlease continue the conversation from where",
  "\nThe messages after this summary",
];

/** Leaves out what Claude Code writes around a summary to tell Claude how to use it. */
export function readableSummary(text: string): string {
  let summary = text
    .trim()
    .replace(BEFORE, "")
    .replace(/^<system-reminder>[\s\S]*?<\/system-reminder>\s*/, "")
    .replace(/^Summary:\s*/, "");
  for (const start of AFTER) {
    const at = summary.lastIndexOf(start);
    if (at >= 0) {
      summary = summary.slice(0, at);
      break;
    }
  }
  return summary.trim();
}
