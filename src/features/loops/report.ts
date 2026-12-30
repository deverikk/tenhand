import type { Report } from "./engine";

export const REPORT_TOOL = "mcp__tenhand__loop_report";

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

/** Reads what Claude told its loop; anything it got wrong is left out. */
export function readReport(input: unknown): Report | null {
  if (!input || typeof input !== "object") return null;
  const { summary, changes, notes } = input as Record<string, unknown>;
  if (!text(summary)) return null;
  return {
    summary: text(summary),
    changes: (Array.isArray(changes) ? changes : []).flatMap((change: Record<string, unknown> | null) => {
      const what = text(change?.what);
      return what ? [{ what, where: text(change?.where), link: text(change?.link) || null }] : [];
    }),
    ...(typeof notes === "string" && { notes: notes.trim() }),
  };
}
