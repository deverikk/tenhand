import { describe, expect, it } from "vitest";
import { createFileMemory, messageKey } from "./fileMemory";

const at = (lineText: string) => ({ shown: "a.ts", path: "C:\\p\\a.ts", lineText });

describe("file memory", () => {
  it("keeps what a link first meant, across restarts", () => {
    let saved: string | null = null;
    const store = { load: () => saved, save: (text: string) => void (saved = text) };
    const memory = createFileMemory(store);
    memory.add("m", { "a.ts:1": at("first") });
    memory.add("m", { "a.ts:1": at("later"), "a.ts:2": at("second") });
    const reopened = createFileMemory(store);
    expect(reopened.get("m", "a.ts:1")?.lineText).toBe("first");
    expect(reopened.get("m", "a.ts:2")?.lineText).toBe("second");
    expect(reopened.get("other", "a.ts:1")).toBeUndefined();
  });

  it("forgets the oldest messages and survives a broken save", () => {
    const memory = createFileMemory({ load: () => "{oops", save: () => {} });
    for (let i = 0; i <= 400; i++) memory.add(`m${i}`, { a: at("x") });
    expect(memory.get("m0", "a")).toBeUndefined();
    expect(memory.get("m400", "a")).toBeDefined();
  });

  it("tells messages and folders apart", () => {
    expect(messageKey("C:\\a", "text")).toBe(messageKey("c:/A/", "text"));
    expect(messageKey("C:\\a", "text")).not.toBe(messageKey("C:\\b", "text"));
    expect(messageKey("C:\\a", "text")).not.toBe(messageKey("C:\\a", "texts"));
  });
});
