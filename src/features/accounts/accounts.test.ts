import { describe as group, expect, it } from "vitest";
import type { PlanUsage } from "../session/protocol";
import { aboutAccount, describe, endsSoon, firstBack, initials, withRoom, type ClaudeAccount } from "./accounts";

const now = Date.parse("2026-12-29T12:00:00Z");
const at = (hours: number) => new Date(now + hours * 3_600_000).toISOString();

const account = (id: string, rest: Partial<ClaudeAccount> = {}): ClaudeAccount => ({
  id,
  inUse: false,
  signedIn: true,
  sessions: 0,
  folder: "",
  email: `${id}@example.com`,
  name: null,
  org: null,
  orgId: null,
  role: null,
  plan: "pro",
  method: "claude.ai",
  overruled: false,
  loginEnds: null,
  ...rest,
});
const used = (percent: number, hours = 2): PlanUsage => ({
  plan: "Pro",
  limits: [{ id: "five_hour", label: "5-hour limit", percent, resetsAt: at(hours) }],
});

group("describe", () => {
  it("says the plan and the fullest limit", () => {
    expect(describe(account("sam"), used(32), false, now).text).toBe("Pro plan · 5-hour limit 32%");
    expect(describe(account("sam"), used(100), false, now).text).toMatch(/^Pro plan · 5-hour limit reached, resets /);
    expect(describe(account("sam"), undefined, false, now).text).toBe("Pro plan");
  });

  it("names the organization only on a plan people share", () => {
    expect(aboutAccount(account("sam", { org: "Sam's organization" }))).toBe("Pro plan");
    expect(aboutAccount(account("sam", { org: "Acme", plan: "team" }))).toBe("Acme · Team plan");
    expect(aboutAccount(account("sam", { plan: null, method: "api_key" }))).toBe("API key");
  });

  it("tells an ended sign-in from one that never was", () => {
    expect(describe(account("sam", { signedIn: false }), undefined, false, now)).toEqual({
      text: "Sign in again to use it",
      wrong: true,
    });
    expect(describe(account("main", { signedIn: false, email: null }), undefined, false, now).wrong).toBe(false);
    expect(describe(account("sam"), used(32), true, now).text).toBe("Couldn't check this account");
  });

  it("has initials for every account", () => {
    const all = [
      account("main", { email: null }),
      account("home", { email: "sam@example.com" }),
      account("work", { email: "sam@acme.example" }),
    ];
    expect(all.map((one) => initials(one, all))).toEqual(["CL", "SA", "AC"]);
  });
});

group("endsSoon", () => {
  it("only speaks up in the last days", () => {
    expect(endsSoon(account("sam", { loginEnds: at(24 * 9) }), now)).toBeNull();
    expect(endsSoon(account("sam", { loginEnds: at(60) }), now)).toBe("in about 3 days");
    expect(endsSoon(account("sam", { loginEnds: at(3) }), now)).toBe("within a day");
    expect(endsSoon(account("sam", { loginEnds: at(-1) }), now)).toBeNull();
    expect(endsSoon(account("sam", { loginEnds: at(3), signedIn: false }), now)).toBeNull();
  });
});

group("another account at a limit", () => {
  const all = [account("a"), account("b"), account("c", { signedIn: false }), account("d")];
  const readings: Record<string, PlanUsage | null> = { a: used(100, 3), b: used(40), c: used(0) };

  it("offers only those known to have room", () => {
    expect(withRoom(all, "a", (id) => readings[id], now).map(({ id }) => id)).toEqual(["b"]);
  });

  it("names the one that is back first when all are at a limit", () => {
    const full = { a: used(100, 3), b: used(100, 1), d: used(100, 5) } as Record<string, PlanUsage>;
    expect(firstBack(all, (id) => full[id], now)?.account.id).toBe("b");
    expect(firstBack(all, (id) => readings[id], now)).toBeNull();
  });
});
