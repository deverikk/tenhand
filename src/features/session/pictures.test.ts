import { describe, expect, it } from "vitest";
import { newTurn } from "./messages";
import { extensionOf, pictureBytes, pictureSize, picturesIn, whyNotShown } from "./pictures";
import type { ToolCall } from "./ToolCard";

const base64 = (bytes: number[]) => btoa(String.fromCharCode(...bytes));
const zeros = (count: number) => Array<number>(count).fill(0);
const letters = (text: string) => [...text].map((letter) => letter.charCodeAt(0));

describe("pictureSize", () => {
  it("reads PNG, GIF, JPEG and WebP headers", () => {
    const png = [...zeros(16), 0, 0, 5, 0, 0, 0, 2, 0xd0, ...zeros(40)];
    expect(pictureSize({ type: "image/png", data: base64(png) })).toEqual({ width: 1280, height: 720 });
    const gif = [...letters("GIF89a"), 0x40, 1, 0xf0, 0, ...zeros(8)];
    expect(pictureSize({ type: "image/gif", data: base64(gif) })).toEqual({ width: 320, height: 240 });
    const jpeg = [0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 1, 0xff, 0xc0, 0, 11, 8, 2, 0xd0, 5, 0, ...zeros(8)];
    expect(pictureSize({ type: "image/jpeg", data: base64(jpeg) })).toEqual({ width: 1280, height: 720 });
    const webp = [...letters("RIFF"), ...zeros(4), ...letters("WEBPVP8X"), ...zeros(8), 0xff, 4, 0, 0xcf, 2, 0];
    expect(pictureSize({ type: "image/webp", data: base64(webp) })).toEqual({ width: 1280, height: 720 });
  });

  it("has no size for a broken or unknown picture", () => {
    expect(pictureSize({ type: "image/png", data: "" })).toBeNull();
    expect(pictureSize({ type: "image/png", data: "%%" })).toBeNull();
    expect(pictureSize({ type: "image/heic", data: base64(zeros(40)) })).toBeNull();
  });
});

it("says why a picture isn't shown", () => {
  const data = "A".repeat(4 * 1024 * 1024);
  expect(whyNotShown({ type: "image/heic", data })).toBe(
    "This picture can't be shown. It was a type Tenhand can't open (HEIC, 3 MB).",
  );
  expect(whyNotShown({ type: "image/png", data: "AAAA" })).toContain("It may be damaged (PNG");
});

it("keeps the bytes and names the file type", () => {
  expect([...pictureBytes(base64([0, 200, 255]))]).toEqual([0, 200, 255]);
  expect(["image/jpeg", "image/svg+xml", "image/png"].map(extensionOf)).toEqual(["jpg", "svg", "png"]);
});

it("lists every picture in the session in order, but those it can't show", () => {
  const tool = (id: string, ...types: string[]): ToolCall => ({
    kind: "tool",
    id,
    name: "Read",
    summary: "",
    status: "done",
    pictures: types.map((type) => ({ type, data: "" })),
  });
  const turns = [
    { ...newTurn("a"), items: [tool("t1", "image/png", "image/heic")] },
    { ...newTurn("b"), items: [tool("t2", "image/heic", "image/jpeg")] },
  ];
  expect(picturesIn(turns, (step) => step.name).map(({ id, label }) => [id, label])).toEqual([
    ["t1:0", "Read"],
    ["t2:1", "Read"],
  ]);
});
