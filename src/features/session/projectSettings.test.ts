import { createRoot, createSignal } from "solid-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const saved: Record<string, object> = {};
let refuse = false;
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (name: string, args: { folder: string; defaults: object }) => {
    if (name === "project_defaults") return saved[args.folder] ?? {};
    if (refuse) throw new Error("full disk");
    saved[args.folder] = args.defaults;
  },
}));

const [working, setWorking] = createSignal<string[]>([]);
vi.mock("./runs", () => ({
  runs: {
    ids: () => ["a", "b", "c"],
    running: (id: string) => working().includes(id),
    get: (id: string) => ({ folder: id === "c" ? "C:\\other" : "C:\\app" }),
  },
}));

const { oldVariables, projectSettings, startFolderOf } = await import("./projectSettings");
const { followProject } = await import("./projectChoices");

beforeEach(() => {
  refuse = false;
});

describe("projectSettings", () => {
  it("counts a folder once, however it is written, and puts back what couldn't be saved", async () => {
    await projectSettings.change("C:\\one", { effort: "high" });
    expect(projectSettings.of("c:/one/").effort).toBe("high");
    refuse = true;
    await expect(projectSettings.change("C:\\one", { effort: "low" })).rejects.toThrow("full disk");
    expect(projectSettings.of("C:\\one").effort).toBe("high");
  });
});

describe("startFolderOf", () => {
  it("names the folder only when it isn't the project's own", async () => {
    expect(startFolderOf(null)).toBeNull();
    await projectSettings.change("C:\\studio\\web", { startFolder: "C:\\studio" });
    expect(startFolderOf("c:/studio/web")).toBe("C:\\studio");
    await projectSettings.change("C:\\studio\\web", { startFolder: "c:/studio/web/" });
    expect(startFolderOf("C:\\studio\\web")).toBeNull();
  });
});

describe("followProject", () => {
  it("switches choices with the project, except those made by hand", async () => {
    await projectSettings.change("C:\\two", { model: "opus", effort: "low" });
    await projectSettings.change("C:\\three", { model: "haiku", place: "checkout" });
    const [folder, setFolder] = createSignal("C:\\two");
    const [open, setOpen] = createSignal(true);
    const shown: Record<string, unknown> = {};
    const { project, dispose } = createRoot((dispose) => ({
      dispose,
      project: followProject(folder, open, {
        model: (value) => (shown.model = value),
        effort: (value) => (shown.effort = value),
        place: (value) => (shown.place = value),
      }),
    }));
    expect(shown).toEqual({ model: "opus", effort: "low", place: null });

    project.chose("effort");
    shown.effort = "max";
    setFolder("C:\\three");
    expect(shown).toEqual({ model: "haiku", effort: "max", place: "checkout" });

    project.follow("effort");
    expect(shown.effort).toBeNull();

    setOpen(false);
    await projectSettings.change("C:\\three", { model: "sonnet" });
    expect(shown.model).toBe("haiku");
    dispose();
  });
});

describe("oldVariables", () => {
  it("counts the project's working sessions until they finish", () => {
    setWorking(["a", "b", "c"]);
    oldVariables.note("C:\\app");
    expect(oldVariables.count("C:\\app")).toBe(2);
    setWorking(["b"]);
    expect(oldVariables.count("C:\\app")).toBe(1);
    setWorking(["a", "b"]);
    expect(oldVariables.count("C:\\app")).toBe(1);
    setWorking([]);
    expect(oldVariables.count("C:\\app")).toBe(0);
  });
});
