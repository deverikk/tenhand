import { describe, expect, it } from "vitest";
import {
  aboutFile,
  dropWords,
  fitWithin,
  isLongPaste,
  labelOf,
  lineCount,
  pastedName,
  pictureType,
  problemWith,
  quotedPath,
  renamed,
  spokenName,
  tilesThatFit,
  type Added,
} from "./attachments";

const added = (changes: Partial<Added>): Added => ({
  outcome: "file",
  name: "a.txt",
  path: "C:\\a.txt",
  size: 1024,
  pages: null,
  ...changes,
});

describe("pasted text", () => {
  it("becomes an attachment when it is long either way", () => {
    expect(isLongPaste("a\n".repeat(20))).toBe(false);
    expect(isLongPaste("a\n".repeat(21))).toBe(true);
    expect(isLongPaste("a".repeat(2000))).toBe(false);
    expect(isLongPaste("a".repeat(2001))).toBe(true);
  });

  it("doesn't count the end of the last line as a line", () => {
    expect(lineCount("a\nb\n")).toBe(2);
    expect(lineCount("a")).toBe(1);
  });
});

describe("files", () => {
  it("say what they are", () => {
    expect(aboutFile({ name: "a.pdf", size: 1, pages: 1 })).toBe("PDF · 1 page");
    expect(aboutFile({ name: "a.pdf", size: 1, pages: 12 })).toBe("PDF · 12 pages");
    expect(aboutFile({ name: "notes.txt", size: 2048, pages: null })).toMatch(/^Text · 2/);
    expect(aboutFile({ name: "LICENSE", size: 2048, pages: null })).toMatch(/^Text · /);
    expect(aboutFile({ name: "data.csv", size: 2048, pages: null })).toMatch(/^CSV · /);
  });

  it("say why they can't go", () => {
    expect(problemWith(added({}))).toBeNull();
    expect(problemWith(added({ outcome: "unreadable", name: "a.zip" }))).toBe("Claude can't read zip files");
    expect(problemWith(added({ outcome: "tooBig" }))).toMatch(/^Too big: .*, the most is 30 MB$/);
    expect(problemWith(added({ outcome: "missing" }))).toBe("Not there any more");
  });
});

describe("pictures", () => {
  const bytes = (...parts: (string | number)[]) =>
    new Uint8Array(
      parts.flatMap((part) => (typeof part === "string" ? [...part].map((c) => c.charCodeAt(0)) : [part])),
    );

  it("are told by their content", () => {
    expect(pictureType(bytes(0x89, "PNG"))).toBe("png");
    expect(pictureType(bytes(0xff, 0xd8, 0xff))).toBe("jpg");
    expect(pictureType(bytes("GIF89a"))).toBe("gif");
    expect(pictureType(bytes("RIFF", 0, 0, 0, 0, "WEBP"))).toBe("webp");
    expect(pictureType(bytes("BM", 0, 0))).toBeNull();
    expect(pictureType(bytes())).toBeNull();
  });

  it("keep their shape when made smaller", () => {
    expect(fitWithin(5000, 1000)).toEqual({ width: 2000, height: 400 });
    expect(fitWithin(300, 200)).toEqual({ width: 300, height: 200 });
    expect(fitWithin(9000, 1)).toEqual({ width: 2000, height: 1 });
  });

  it("are named after what they became", () => {
    expect(renamed("a.bmp", "png")).toBe("a.png");
    expect(renamed("a.JPEG", "jpg")).toBe("a.JPEG");
    expect(renamed("photo", "png")).toBe("photo.png");
  });

  it("get a name with the time when they are screenshots", () => {
    const at = new Date(2026, 0, 1, 9, 5);
    expect(pastedName({ name: "image.png", type: "image/png" }, at)).toBe("Screenshot 09.05.png");
    expect(pastedName({ name: "cat.png", type: "image/png" }, at)).toBe("cat.png");
  });
});

describe("tiles", () => {
  it("leave room for the one that counts the rest", () => {
    expect(tilesThatFit([44, 44, 44], 146, 1, 7, 44)).toBe(3);
    expect(tilesThatFit([44, 44, 44, 44], 146, 1, 7, 44)).toBe(2);
    expect(tilesThatFit([210, 210], 100, 1, 7, 44)).toBe(0);
    expect(tilesThatFit([], 100, 1, 7, 44)).toBe(0);
  });

  it("take a second row where there may be one", () => {
    expect(tilesThatFit([100, 100, 100, 100], 210, 2, 7, 44)).toBe(4);
    expect(tilesThatFit([100, 100, 100, 100, 100], 210, 2, 7, 44)).toBe(3);
  });

  it("are read out with their place", () => {
    expect(spokenName({ kind: "image", name: "Screenshot 14.12.png" }, 0, 3)).toBe("Screenshot 14.12, picture, 1 of 3");
    expect(spokenName({ kind: "file", name: "a.pdf" }, 1, 3)).toBe("a.pdf, file, 2 of 3");
  });
});

it("calls a message without words after its attachments", () => {
  const files = ["a.pdf", "b.txt"].map((name) => ({ kind: "file" as const, name, path: name }));
  expect(labelOf("", files)).toBe("a.pdf, b.txt");
  expect(labelOf("Look", files)).toBe("Look");
});

it("says what a drop will do", () => {
  expect(dropWords(["a", "b"], []).title).toBe("Drop to attach 2 files");
  expect(dropWords(["C:\\src"], ["C:\\src"]).title).toBe("Drop to mention src");
});

it("quotes a path with spaces", () => {
  expect(quotedPath("C:\\My files")).toBe('"C:\\My files"');
  expect(quotedPath("C:\\src")).toBe("C:\\src");
});
