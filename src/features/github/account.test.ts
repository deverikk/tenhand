import { describe as group, expect, it, vi } from "vitest";
import type { Account } from "./account";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const { describe, signOutWarning } = await import("./account");

const account = (patch: Partial<Account>): Account => ({
  login: "octo",
  name: null,
  source: "gh",
  trouble: null,
  newProjects: false,
  repos: [],
  ...patch,
});

group("describe", () => {
  it("says how an account is signed in and what uses it", () => {
    expect(describe(account({}))).toBe("Signed in through gh · No projects yet");
    expect(describe(account({ source: "tenhand", repos: ["acme/api", "acme/web"] }))).toBe(
      "Signed in with a code · acme/api, acme/web",
    );
    expect(describe(account({ repos: ["a/a", "a/b", "a/c"] }))).toContain("3 projects");
    expect(describe(account({ trouble: "GitHub no longer accepts this sign-in." }))).toBe(
      "GitHub no longer accepts this sign-in.",
    );
  });

  it("names what signing out takes away", () => {
    expect(signOutWarning(account({ repos: ["acme/api"] }))).toBe(
      "Tenhand can't use it for acme/api anymore. It's signed out of gh too, so your terminal can't use it either. Nothing on this computer is changed.",
    );
    expect(signOutWarning(account({ source: "tenhand" }))).toBe("Nothing on this computer is changed.");
  });
});
