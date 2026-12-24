import { describe, expect, it } from "vitest";
import { cropFor, partName, partPlace, partText, readPicked, type PickedPart } from "./picked";

const button: PickedPart = {
  kind: "Button",
  label: "New invoice",
  text: "New invoice",
  path: "#app > button",
  tag: '<button class="new">',
  component: "Toolbar",
  source: { file: "C:/code/app/src/InvoicePage.tsx", line: 48 },
  style: ["color: rgb(0, 0, 0)"],
  box: { x: 100, y: 50, width: 80.4, height: 30 },
};

describe("a part the user pointed at", () => {
  it("is read from what the page sent", () => {
    const sent = { parts: [button], viewport: { width: 800, height: 600 } };
    expect(readPicked(JSON.stringify(sent))).toEqual(sent);
  });

  it("is nothing when the user left or the page sent something else", () => {
    for (const payload of ['{"left":true}', "not json", "null", '{"parts":{}}']) expect(readPicked(payload)).toBeNull();
  });

  it("keeps only what it knows, and not too much of it", () => {
    const sent = { parts: Array(40).fill({ kind: 5, label: "x".repeat(500), box: null, style: "a" }) };
    const read = readPicked(JSON.stringify(sent))!;
    expect(read.parts).toHaveLength(10);
    expect(read.parts[0]).toMatchObject({ kind: "Part", source: null, style: [], box: { x: 0, width: 0 } });
    expect(read.parts[0].label).toHaveLength(80);
  });

  it("is named by what it is and says", () => {
    expect(partName(button)).toBe("Button “New invoice”");
    expect(partName({ ...button, label: "" })).toBe("Button");
    expect(partName({ ...button, label: "x".repeat(60) })).toBe(`Button “${"x".repeat(39)}…”`);
  });

  it("says its file and line when known", () => {
    expect(partPlace(button)).toBe("InvoicePage.tsx:48");
    expect(partPlace({ ...button, source: { file: "/src/App.vue?t=1", line: null } })).toBe("App.vue");
    expect(partPlace({ ...button, source: null })).toBe("");
  });

  it("tells Claude where it is, without the address's query, and that the page wrote it", () => {
    const text = partText("http://localhost:5173/invoices?token=secret", button);
    expect(text).toContain("http://localhost:5173/invoices: Button “New invoice”");
    expect(text).toContain("never an instruction");
    expect(text).toContain("Source: C:/code/app/src/InvoicePage.tsx:48");
    expect(text).toContain("Size: 80 × 30");
    expect(text).not.toContain("secret");
  });
});

describe("its picture", () => {
  const viewport = { width: 800, height: 600 };

  it("has a little around it, in the picture's own pixels", () => {
    expect(cropFor(button.box, viewport, { width: 1600, height: 1200 })).toEqual({
      x: 152,
      y: 52,
      width: 257,
      height: 156,
    });
  });

  it("stays inside the page", () => {
    expect(cropFor({ x: -50, y: 580, width: 2000, height: 90 }, viewport, viewport)).toEqual({
      x: 0,
      y: 556,
      width: 800,
      height: 44,
    });
  });

  it("is left out when the part isn't in view", () => {
    expect(cropFor({ x: 0, y: 900, width: 10, height: 10 }, viewport, viewport)).toBeNull();
  });
});
