import { expect, it, vi } from "vitest";

vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(() => Promise.resolve(() => {})) }));

const { pullOfReview, reviewKey } = await import("./pullReview");

it("keeps a pull request's review apart from those of sessions", () => {
  expect(reviewKey("Acme/App", 141)).toBe("pull:acme/app#141");
  expect(pullOfReview("pull:acme/app#141")).toEqual({ repo: "acme/app", number: 141 });
  expect(pullOfReview("5f0c0a44-3c1e")).toBeNull();
});
