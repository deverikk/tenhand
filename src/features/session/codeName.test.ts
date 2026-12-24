import { describe, expect, it } from "vitest";
import { extensionFor, languageOf, namedFile, placedIn } from "./codeName";

const path = (info: string, code = "x\n", above?: string) => namedFile(info, code, above)?.path ?? null;

describe("the file a code block names", () => {
  it("reads it beside the language", () => {
    expect(path("ts src/app.ts")).toBe("src/app.ts");
    expect(path('ts title="src/app.ts"')).toBe("src/app.ts");
    expect(path("tsx filename=app.tsx")).toBe("app.tsx");
    expect(path("ts:src/app.ts")).toBe("src/app.ts");
    expect(path("12:40:src/app.ts")).toBe("src/app.ts");
    expect(path("src/app.ts")).toBe("src/app.ts");
  });

  it("reads it in a comment on the first line", () => {
    expect(path("ts", "// src/app.ts\nlet a;\n")).toBe("src/app.ts");
    expect(path("py", "# tools/run.py\n")).toBe("tools/run.py");
    expect(path("html", "<!-- index.html -->\n<p>\n")).toBe("index.html");
    expect(path("ts", "// Sorts app.ts first\n")).toBeNull();
  });

  it("reads it above, when nothing else is said there", () => {
    expect(path("ts", "x\n", "**`src/app.ts`**:")).toBe("src/app.ts");
    expect(path("ts", "x\n", "`src/app.ts:12`")).toBe("src/app.ts");
    expect(path("ts", "x\n", "Change src/app.ts like this:")).toBeNull();
  });

  it("doesn't take other words for one", () => {
    for (const info of ["ts", "", "bash", "ts {1,3}", "c++"]) expect(path(info)).toBeNull();
    expect(path("bash", "#!/bin/bash\n")).toBeNull();
  });
});

describe("a code block's language", () => {
  it("is found beside a file", () => {
    expect(["ts", "ts:src/app.ts", "src/app.rs", "12:40:src/app.py", "c++", ""].map(languageOf)).toEqual([
      "ts",
      "ts",
      "rs",
      "py",
      "c++",
      "",
    ]);
  });

  it("gives the ending to save it with", () => {
    expect(["typescript", "ts", "bash", "", "klingon"].map(extensionFor)).toEqual(["ts", "ts", "sh", "txt", "txt"]);
  });
});

describe("code in the place of its file", () => {
  const file = "import a\n\nfunction one() {\n  return 1;\n}\n\nfunction two() {\n  return 2;\n}\n";

  it("keeps what comes before and after a part", () => {
    const code = "function one() {\n  return 10;\n}\n";
    expect(placedIn(file, code)).toBe(file.replace("return 1;", "return 10;"));
  });

  it("replaces a first or last line that was changed", () => {
    const code = "function one(a) {\n  return 1;\n}\n";
    expect(placedIn(file, code)).toBe(file.replace("one()", "one(a)"));
    expect(placedIn("a = 1\nb = 2\nc = 3\n", "a = 1\nb = 5\n")).toBe("a = 1\nb = 5\nc = 3\n");
  });

  it("takes a whole file as it is", () => {
    const code = file.replace("return 2;", "return 20;");
    expect(placedIn(file, code)).toBe(code);
  });

  it("leaves out the comment that only names the file, and Windows line ends", () => {
    expect(placedIn(file.replaceAll("\n", "\r\n"), `// src/app.ts\n${file}`)).toBe(file);
  });

  it("says when the two have nothing in common", () => {
    expect(placedIn(file, "SELECT 1;\n")).toBeNull();
  });
});
