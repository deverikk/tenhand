import { describe as group, expect, it } from "vitest";
import { describe, type Status } from "./account";

const status = (patch: Partial<Status>): Status => ({ account: null, deviceFlow: true, reason: null, ...patch });

group("describe", () => {
  it("names the account and where its sign-in came from", () => {
    expect(describe(status({ account: { login: "octo", name: null, source: "gh" } }))).toBe(
      "Signed in as octo through the gh command, for pull requests and checks",
    );
    expect(describe(status({ account: { login: "octo", name: null, source: "tenhand" } }))).toContain("from Tenhand");
  });

  it("points to gh when Tenhand can't sign in itself", () => {
    expect(describe(status({ deviceFlow: false }))).toContain("gh auth login");
    expect(describe(status({}))).toBe("Not connected. Sign in to see pull requests and checks");
  });

  it("shows why a found sign-in was refused", () => {
    expect(describe(status({ reason: "GitHub no longer accepts this sign-in." }))).toBe(
      "GitHub no longer accepts this sign-in.",
    );
    expect(describe(undefined)).toBe("Checking…");
  });
});
