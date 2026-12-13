import { beforeEach, describe, expect, it, vi } from "vitest";
import { folderParent, hasFolder, loadRecentFolders, saveRecentFolders, shortPath, without } from "./folders";

const home = "C:\\Users\\me";

describe("folderParent", () => {
  it("shortens folders under home with ~", () => {
    expect(folderParent("C:\\Users\\me\\Documents\\tenhand", home)).toBe("~\\Documents");
    expect(folderParent("C:\\Users\\me\\tenhand", home)).toBe("~");
  });

  it("doesn't treat a folder with a similar name as home", () => {
    expect(folderParent("C:\\Users\\meg\\tenhand", home)).toBe("C:\\Users\\meg");
  });

  it("shows drive roots with their slash", () => {
    expect(folderParent("D:\\tenhand", home)).toBe("D:\\");
  });

  it("is empty for a drive root itself", () => {
    expect(folderParent("D:\\", home)).toBe("");
  });
});

describe("shortPath", () => {
  it("writes folders under home with ~", () => {
    expect(shortPath("C:\\Users\\me\\Documents\\Tenhand", home)).toBe("~\\Documents\\Tenhand");
    expect(shortPath("C:\\Users\\me", home)).toBe("~");
  });

  it("leaves other folders whole", () => {
    expect(shortPath("D:\\code\\Tenhand", home)).toBe("D:\\code\\Tenhand");
    expect(shortPath("C:\\Users\\meg\\Tenhand", home)).toBe("C:\\Users\\meg\\Tenhand");
  });
});

describe("hasFolder and without", () => {
  const folders = ["C:\\a", "C:\\b\\"];

  it("match folders however they are written", () => {
    expect(hasFolder(folders, "c:\\B")).toBe(true);
    expect(hasFolder(folders, "C:\\c")).toBe(false);
    expect(without(folders, "C:\\B")).toEqual(["C:\\a"]);
  });
});

describe("saved folder lists", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
    });
  });

  it("round-trip through localStorage", () => {
    saveRecentFolders(["C:\\a", "C:\\b"]);
    expect(loadRecentFolders()).toEqual(["C:\\a", "C:\\b"]);
  });

  it("drop anything that isn't a path string", () => {
    localStorage.setItem("tenhand.session.recentFolders", JSON.stringify(["C:\\a", 4, null]));
    expect(loadRecentFolders()).toEqual(["C:\\a"]);
  });

  it("recover from corrupt data", () => {
    localStorage.setItem("tenhand.session.recentFolders", "{oops");
    expect(loadRecentFolders()).toEqual([]);
  });
});
