import { askConfirm } from "../../ui/confirm";
import { labelOf, MAIN, type ClaudeAccount } from "./accounts";
import { claudeAccounts } from "./store";

/** Asks before another account, and so its organization, gets a whole conversation. */
export function askToMove(from: string, to: string) {
  const next = claudeAccounts.find(to)!;
  const others = next.orgId !== claudeAccounts.find(from)?.orgId && next.org;
  return askConfirm({
    title: `Go on with ${labelOf(next)}?`,
    body: `Claude reads this whole conversation again with that account${others ? `, so ${others} gets it too` : ""}. It counts toward that plan.`,
    action: "Go on with it",
  });
}

export async function signOut(account: ClaudeAccount) {
  const sure = await askConfirm({
    title: `Sign out ${labelOf(account)}?`,
    body:
      account.id === MAIN
        ? "Claude Code uses this account in your terminal too, so it's signed out there as well."
        : "It stays in the list, so you can sign in again. Its sessions wait until then.",
    action: "Sign out",
    danger: true,
  });
  if (sure) await claudeAccounts.signOut(account.id);
}

export async function remove(account: ClaudeAccount) {
  const others = claudeAccounts.all().filter(({ id }) => id !== account.id);
  const next = others.find(({ inUse }) => inUse) ?? others.find(({ id }) => id === MAIN);
  const count = account.sessions;
  const sessions = `${count === 1 ? "Its session stays and goes" : `Its ${count} sessions stay and go`} on with ${next ? labelOf(next) : "your other account"}, which then gets those conversations.`;
  const sure = await askConfirm({
    title: `Remove ${labelOf(account)}?`,
    body: ["It's signed out on this computer.", count && sessions].filter(Boolean).join(" "),
    action: "Remove",
    danger: true,
  });
  if (sure) await claudeAccounts.remove(account.id);
}
