import { describe, expect, it } from "vitest";
import { pictureFor, type FileIconSet } from "./fileIcons";

const set: FileIconSet = {
  key: "acme.icons/quiet",
  title: "Quiet",
  from: "Icons",
  base: "",
  file: "file.svg",
  folder: "folder.svg",
  folderOpen: "open.svg",
  names: { "package.json": "npm.svg" },
  extensions: { ts: "ts.svg", "test.ts": "test.svg", json: "json.svg" },
  folders: { src: "src.svg" },
};

describe("pictureFor", () => {
  it("goes by name, then by the longest ending", () => {
    expect(pictureFor(set, "web/Package.json")).toBe("npm.svg");
    expect(pictureFor(set, "a.b.test.ts")).toBe("test.svg");
    expect(pictureFor(set, "C:\\shop\\a.TS")).toBe("ts.svg");
    expect(pictureFor(set, "LICENSE")).toBe("file.svg");
    expect(pictureFor(set, "constructor")).toBe("file.svg");
  });

  it("knows folders by name and by whether they are open", () => {
    expect(pictureFor(set, "app/src/", "open")).toBe("src.svg");
    expect(pictureFor(set, "docs", "open")).toBe("open.svg");
    expect(pictureFor({ ...set, folderOpen: null }, "docs", "open")).toBe("folder.svg");
    expect(pictureFor({ ...set, folder: null }, "docs", "closed")).toBeNull();
  });
});
