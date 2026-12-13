import { createRoot } from "solid-js";
import { beforeAll, describe, expect, it, vi } from "vitest";

let folderState: typeof import("./folderState");

beforeAll(async () => {
  const store = new Map([["tenhand.session.folder", "C:\\code\\Tenhand"]]);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
  });
  folderState = await import("./folderState");
});

describe("current project", () => {
  it("starts from the last chosen folder", () => {
    expect(folderState.currentProject.folder()).toBe("C:\\code\\Tenhand");
  });

  it("is shared by every session's folder state", () => {
    createRoot((dispose) => {
      const first = folderState.createFolderState();
      const second = folderState.createFolderState();
      first.select("C:\\code\\site");
      expect(second.folder()).toBe("C:\\code\\site");
      folderState.currentProject.set("C:\\code\\other");
      expect(first.folder()).toBe("C:\\code\\other");
      dispose();
    });
  });
});
