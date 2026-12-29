import { expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const { createRepoAccounts } = await import("./repoAccounts");

it("asks once per repository, and again after the account changed", async () => {
  let login = "deverikk";
  const call = vi.fn(async (command: string, args: { login?: string }) => {
    if (command === "github_use_account") login = args.login!;
    return { login, accounts: ["deverikk", "sam-acme"], ask: [] };
  });
  const accounts = createRepoAccounts(call as never);
  expect(accounts.of("Acme/API")).toBeUndefined();
  accounts.of("acme/api");
  await vi.waitFor(() => expect(accounts.of("acme/api")?.login).toBe("deverikk"));
  expect(call).toHaveBeenCalledTimes(1);

  await accounts.use("acme/api", "sam-acme");
  expect(accounts.of("acme/api")?.login).toBe("sam-acme");
  expect(accounts.changes()).toBe(1);
  expect(accounts.of(null)).toBeUndefined();
});
