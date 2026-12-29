import type { SessionOptions } from "./protocol";
import { formatCost } from "./usage";

export const PRESETS = [2, 5, 10];
const STEPS = [2, 5, 10, 20, 50, 100, 200, 500, 1000];
const NEARLY = 0.8;

/** "$5.00", also for whole amounts, as limits are read next to what was spent. */
export const amount = (usd: number) => `$${usd.toFixed(2)}`;
/** "$5" where the cents say nothing. */
export const shortAmount = (usd: number) => (Number.isInteger(usd) ? `$${usd}` : amount(usd));

/** The amount in what was typed, or null when it isn't one. */
export function parseAmount(text: string): number | null {
  const typed = text
    .trim()
    .replace(/^\$\s*/, "")
    .replace(",", ".");
  if (!/^(\d+\.?\d*|\.\d+)$/.test(typed)) return null;
  const usd = Math.round(Number(typed) * 100) / 100;
  return usd > 0 ? usd : null;
}

/** Why this can't be the limit. */
export const limitProblem = (usd: number | null, spent: number) =>
  usd === null
    ? "Type an amount, such as 5.00."
    : usd <= spent
      ? `It has already used ${formatCost(spent)}. Choose more than that.`
      : null;

/** The next limit to offer once this one is used up. */
export const raisedLimit = (limit: number, spent: number) =>
  STEPS.find((step) => step > Math.max(limit, spent) * 1.2) ?? Math.ceil((Math.max(limit, spent) * 2) / 100) * 100;

export const reached = (limit: number | null, spent: number) => limit !== null && spent >= limit;
export const nearly = (limit: number | null, spent: number) =>
  limit !== null && spent >= limit * NEARLY && !reached(limit, spent);

export function costNote(plan: string | null | undefined, fast: boolean): string | null {
  if (plan === undefined) return null;
  const same = "This is what the same work would cost at normal prices.";
  if (fast) return "Fast replies are charged to your usage credits.";
  return plan === null
    ? `You're on a plan, so nothing is charged. ${same}`
    : `You're on a ${plan} plan, so nothing is charged. ${same}`;
}

export const NO_OPTIONS: SessionOptions = {
  folders: [],
  fallbackModel: null,
  fastMode: false,
  limit: null,
  outputStyle: null,
};
export const hasOptions = ({ folders, fallbackModel, fastMode, limit, outputStyle }: SessionOptions) =>
  folders.length > 0 || fallbackModel !== null || fastMode || limit !== null || outputStyle !== null;

export interface SpendingSettings {
  /** What a new session may cost, in US dollars. */
  newLimit: number | null;
}

export function parseSpendingSettings(raw: string | null): SpendingSettings {
  try {
    const { newLimit } = JSON.parse(raw ?? "{}") as Partial<SpendingSettings>;
    return { newLimit: typeof newLimit === "number" && newLimit > 0 ? newLimit : null };
  } catch {
    return { newLimit: null };
  }
}
