import { describe, expect, it } from "vitest";
import { workspace } from "./panes";

describe("workspace", () => {
  it("opens panes asked for before the layout is ready, once it attaches", () => {
    const opened: string[] = [];
    workspace.open("diff");
    const detach = workspace.attach({ open: (id) => opened.push(id), close: () => {} });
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
});
