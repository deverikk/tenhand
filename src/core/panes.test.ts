import { describe, expect, it, vi } from "vitest";
import { forgetLayout, loadLayout, loadPaneSizes, saveLayout, savePaneSizes, workspace } from "./panes";

vi.hoisted(() => {
  const store = new Map<string, string>();
  globalThis.localStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  } as Storage;
});

describe("workspace", () => {
  it("opens panes asked for before the layout is ready, once it attaches", () => {
    const opened: string[] = [];
    workspace.open("diff");
    const detach = workspace.attach({ open: (id) => opened.push(id), close: () => {}, reset: () => {} });
    expect(opened).toEqual(["diff"]);
    workspace.open("terminal");
    expect(opened).toEqual(["diff", "terminal"]);
    detach();
  });

  it("knows which panes are open", () => {
    workspace.setOpen(["chat", "diff"]);
    expect(workspace.isOpen("diff")).toBe(true);
    expect(workspace.isOpen("terminal")).toBe(false);
  });

  it("hands reset to the layout on screen", () => {
    let resets = 0;
    const detach = workspace.attach({ open: () => {}, close: () => {}, reset: () => resets++ });
    workspace.reset();
    expect(resets).toBe(1);
    detach();
  });
});

describe("saved layouts", () => {
  it("keeps one layout per scope", () => {
    saveLayout("c:/code/a", { grid: "a" });
    saveLayout("c:/code/b", { grid: "b" });
    expect(loadLayout("c:/code/a")).toEqual({ grid: "a" });
    expect(loadLayout("c:/code/b")).toEqual({ grid: "b" });
  });

  it("treats a missing, forgotten or damaged layout as none", () => {
    expect(loadLayout("c:/code/never")).toBeNull();
    saveLayout("c:/code/gone", { grid: 1 });
    forgetLayout("c:/code/gone");
    expect(loadLayout("c:/code/gone")).toBeNull();
    localStorage.setItem("tenhand.layout:c:/code/broken", "{not json");
    expect(loadLayout("c:/code/broken")).toBeNull();
  });

  it("remembers docked pane sizes per scope and drops unusable ones", () => {
    savePaneSizes("c:/code/a", { terminal: 180 });
    expect(loadPaneSizes("c:/code/a")).toEqual({ terminal: 180 });
    expect(loadPaneSizes("c:/code/b")).toEqual({});
    localStorage.setItem("tenhand.paneSizes:c:/code/c", JSON.stringify({ terminal: "tall", diff: 0, preview: 420 }));
    expect(loadPaneSizes("c:/code/c")).toEqual({ preview: 420 });
  });
});
