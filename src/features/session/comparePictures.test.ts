import { describe, expect, it } from "vitest";
import { isDrawnFromText, pictureText, pictureType, sharedFrame } from "./comparePictures";

const size = (width: number, height: number, bytes: number) => ({ width, height, bytes });

describe("pictures", () => {
  it("knows which files the window can draw", () => {
    expect(pictureType("a/logo.PNG")).toBe("image/png");
    expect(pictureType("photo.heic")).toBeUndefined();
    expect(pictureType("png")).toBeUndefined();
    expect(isDrawnFromText("chart.svg")).toBe(true);
  });

  it("says what changed about a picture", () => {
    const now = size(640, 200, 48 * 1024);
    expect(pictureText(size(640, 200, 61 * 1024), now)).toBe("640 × 200 · 48 KB, was 61 KB");
    expect(pictureText(size(600, 200, 61 * 1024), now)).toBe("640 × 200 · 48 KB, was 600 × 200 · 61 KB");
    expect(pictureText(null, size(32, 32, 900))).toBe("New picture, 32 × 32 · 900 bytes");
    expect(pictureText(size(1280, 400, 2048), null)).toBe("Deleted, was 1280 × 400 · 2 KB");
    expect(pictureText(null, size(0, 0, 900))).toBe("New picture, 900 bytes");
  });

  it("lines up two sizes without stretching either", () => {
    expect(sharedFrame(size(100, 80, 1), size(200, 40, 1))).toEqual({
      width: 200,
      height: 80,
      before: "50%",
      after: "100%",
    });
  });
});
