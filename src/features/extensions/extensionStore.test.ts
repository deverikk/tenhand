import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: [string, unknown][] = [];
let allowed: Record<string, boolean> = {};
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (command: string, args: { permission: string; allowed: boolean }) => {
    calls.push([command, args]);
    if (command === "allow_extension") allowed = { ...allowed, [args.permission]: args.allowed };
    if (command !== "list_extensions") return null;
    return [
      { id: "a", enabled: true, allowed, manifest: { name: "A", permissions: { "chats.read": "x" }, network: {} } },
    ];
  },
}));
const { extensionStore: store } = await import("./extensionStore");

describe("asking for access", () => {
  beforeEach(async () => {
    allowed = {};
    store.forgetRequests("a");
    await store.refresh();
  });

  it("asks once for the same thing and answers everyone who waits", async () => {
    const waiting = [store.ask("a", "chats.read"), store.ask("a", "chats.read")];
    await Promise.resolve();
    expect(store.requests()).toHaveLength(1);
    await store.answer("a", "chats.read", true);
    expect(await Promise.all(waiting)).toEqual([true, true]);
    expect(await store.ask("a", "chats.read")).toBe(true);
    expect(store.requests()).toHaveLength(0);
  });

  it("doesn't ask again after Not now, until it starts again", async () => {
    const first = store.ask("a", "chats.read");
    await store.answer("a", "chats.read", null);
    expect(await first).toBe(false);
    expect(await store.ask("a", "chats.read")).toBe(false);
    expect(allowed).toEqual({});
    store.forgetRequests("a");
    void store.ask("a", "chats.read");
    await Promise.resolve();
    expect(store.requests()).toHaveLength(1);
  });

  it("refuses what the extension didn't list", async () => {
    await expect(store.ask("a", "files.read")).rejects.toThrow("tenhand-extension.json");
    await expect(store.ask("a", "network:https://evil.example")).rejects.toThrow("evil.example");
    expect(store.requests()).toHaveLength(0);
  });
});
