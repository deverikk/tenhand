import { describe, expect, it } from "vitest";
import { baseName, isWithin, relativePath, samePath, splitPath } from "./paths";

describe("samePath", () => {
  it("ignores case, trailing slashes and slash direction", () => {
    expect(samePath("C:\\Users\\Me\\", "c:\\users\\me")).toBe(true);
    expect(samePath("C:/a/b", "C:\\a\\b")).toBe(true);
  });

  it("tells different folders apart", () => {
    expect(samePath("C:\\a", "C:\\ab")).toBe(false);
  });
});

describe("splitPath and baseName", () => {
  it("split on either slash", () => {
    expect(splitPath("C:\\a/b\\")).toEqual(["C:", "a", "b"]);
  });

  it("returns the last segment", () => {
    expect(baseName("C:\\Projects\\navarch\\")).toBe("navarch");
    expect(baseName("C:\\")).toBe("C:");
  });
});

describe("isWithin", () => {
  it("accepts the folder itself and anything below it", () => {
    expect(isWithin("C:\\a", "C:\\a\\")).toBe(true);
    expect(isWithin("C:\\a\\b\\c.ts", "c:\\A")).toBe(true);
  });

  it("rejects a sibling that shares a prefix", () => {
    expect(isWithin("C:\\foobar\\x", "C:\\foo")).toBe(false);
  });

  it("rejects an empty base", () => {
    expect(isWithin("C:\\a", "")).toBe(false);
  });
});

describe("relativePath", () => {
  it("strips the base folder", () => {
    expect(relativePath("C:\\a\\b\\c.ts", "C:\\a")).toBe("b\\c.ts");
    expect(relativePath("C:/a/b", "C:\\a")).toBe("b");
    expect(relativePath("C:\\x\\y", "C:\\")).toBe("x\\y");
  });

  it("returns . for the base itself", () => {
    expect(relativePath("C:\\a\\", "C:\\a")).toBe(".");
  });

  it("leaves paths outside the base untouched", () => {
    expect(relativePath("C:\\foobar\\x", "C:\\foo")).toBe("C:\\foobar\\x");
    expect(relativePath("D:\\a", "")).toBe("D:\\a");
  });
});
