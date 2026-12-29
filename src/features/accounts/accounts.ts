import type { PlanUsage } from "../session/protocol";
import { blockingLimit, fullName, resetText } from "../usage/limits";

/** The account Claude Code uses by itself. */
export const MAIN = "main";

export interface ClaudeAccount {
  id: string;
  inUse: boolean;
  /** Null until Claude Code has been asked. */
  signedIn: boolean | null;
  /** How many sessions Tenhand started with it. */
  sessions: number;
  folder: string;
  email: string | null;
  name: string | null;
  org: string | null;
  orgId: string | null;
  role: string | null;
  plan: string | null;
  method: string | null;
  /** Signed in with a plan, but a key or a provider is used instead. */
  overruled: boolean;
  loginEnds: string | null;
}

export type Usage = PlanUsage | null | undefined;

const DAY = 24 * 60 * 60 * 1000;
const SOON = 5 * DAY;

const PLANS: Record<string, string> = { pro: "Pro", max: "Max", team: "Team", enterprise: "Enterprise" };
const METHODS: Record<string, string> = {
  "claude.ai": "Claude plan",
  oauth_token: "A token for Claude Code",
  api_key: "API key",
  api_key_helper: "API key from a script",
  third_party: "A cloud provider",
};

export const labelOf = ({ id, email, name, org }: ClaudeAccount) =>
  email ?? name ?? org ?? (id === MAIN ? "Claude account" : "Added account");

/** Has been signed in at some time. */
export const isKnown = ({ email, method }: ClaudeAccount) => !!(email || method);

const firstTwo = (text: string) => text.slice(0, 2).toUpperCase();

/** From the end of the address when an earlier account starts the same way. */
export function initials(account: ClaudeAccount, all: ClaudeAccount[]) {
  const own = firstTwo(labelOf(account));
  const earlier = all.slice(
    0,
    all.findIndex(({ id }) => id === account.id),
  );
  const domain = account.email?.split("@")[1];
  return domain && earlier.some((other) => firstTwo(labelOf(other)) === own) ? firstTwo(domain) : own;
}

export const planName = ({ plan }: ClaudeAccount) => (plan ? (PLANS[plan] ?? plan) : null);

export const methodName = ({ method }: ClaudeAccount) => (method ? (METHODS[method] ?? method) : null);

const isShared = ({ plan }: ClaudeAccount) => plan === "team" || plan === "enterprise";

/** The organization only where it isn't just the person's own. */
export const aboutAccount = (account: ClaudeAccount) => {
  const plan = planName(account);
  return [isShared(account) && account.org, plan ? `${plan} plan` : methodName(account)].filter(Boolean).join(" · ");
};

export function limitText(usage: Usage, now: number): string | null {
  const blocking = blockingLimit(usage, now);
  if (blocking) {
    const reset = blocking.resetsAt ? `, resets ${resetText(blocking.resetsAt, now)}` : "";
    return `${fullName(blocking)} reached${reset}`;
  }
  const [most] = [...(usage?.limits ?? [])].sort((a, b) => b.percent - a.percent);
  return most ? `${fullName(most)} ${most.percent}%` : null;
}

export function describe(account: ClaudeAccount, usage: Usage, silent: boolean, now: number) {
  if (silent) return { text: "Couldn't check this account", wrong: false };
  if (account.signedIn === false) {
    return account.email
      ? { text: "Sign in again to use it", wrong: true }
      : { text: "Tenhand uses Claude Code's sign-in. It needs one to start a session.", wrong: false };
  }
  return { text: [aboutAccount(account), limitText(usage, now)].filter(Boolean).join(" · "), wrong: false };
}

/** How long a sign-in still lasts, when that isn't long. */
export function endsSoon({ signedIn, loginEnds }: ClaudeAccount, now: number): string | null {
  const left = loginEnds ? Date.parse(loginEnds) - now : NaN;
  if (!signedIn || !(left > 0 && left <= SOON)) return null;
  const days = Math.ceil(left / DAY);
  return days === 1 ? "within a day" : `in about ${days} days`;
}

export const dayText = (when: string) =>
  new Date(when).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

/** The other accounts a session could use now. Those whose limits aren't known yet don't count. */
export const withRoom = (
  accounts: ClaudeAccount[],
  except: string,
  usageOf: (id: string) => Usage,
  now: number,
): ClaudeAccount[] =>
  accounts.filter(
    ({ id, signedIn }) => id !== except && signedIn && usageOf(id) !== undefined && !blockingLimit(usageOf(id), now),
  );

/** When every account is at a limit, the one that is back first. */
export function firstBack(accounts: ClaudeAccount[], usageOf: (id: string) => Usage, now: number) {
  const blocked = accounts
    .filter(({ signedIn }) => signedIn)
    .map((account) => ({ account, until: Date.parse(blockingLimit(usageOf(account.id), now)?.resetsAt ?? "") }));
  if (blocked.length < 2 || blocked.some(({ until }) => Number.isNaN(until))) return null;
  const [first] = blocked.sort((a, b) => a.until - b.until);
  return first!;
}
