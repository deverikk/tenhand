import { describe, expect, it } from "vitest";
import { arrowPath, boxBetween, createDrawing, isSlip, markedName, penPath, type Mark } from "./marks";

describe("marks on a picture", () => {
  it("draws a line through the points, and a dot for one", () => {
    expect(
      penPath([
        { x: 1.234, y: 2 },
        { x: 5, y: 6 },
      ]),
    ).toBe("M1.2 2L5 6");
    expect(penPath([{ x: 1, y: 2 }])).toBe("M1 2l0.1 0");
  });

  it("points an arrow's head at where it ends", () => {
    const [line, head] = arrowPath({ x: 0, y: 0 }, { x: 100, y: 0 }, 20).slice(1).split("M");
    expect(line).toBe("0 0L100 0");
    expect(head).toBe("82.4 -9.6L100 0L82.4 9.6");
  });

  it("makes the same box from any corner", () => {
    expect(boxBetween({ x: 50, y: 10 }, { x: 20, y: 40 })).toEqual({ x: 20, y: 10, width: 30, height: 30 });
  });

  it("leaves out slips, but not a dot", () => {
    const point = { x: 5, y: 5 };
    expect(isSlip({ tool: "box", from: point, to: { x: 6, y: 6 } }, 4)).toBe(true);
    expect(isSlip({ tool: "arrow", from: point, to: { x: 60, y: 6 } }, 4)).toBe(false);
    expect(isSlip({ tool: "text", at: point, text: "  " }, 4)).toBe(true);
    expect(isSlip({ tool: "pen", points: [point] }, 4)).toBe(false);
  });

  it("takes the last one back", () => {
    const drawing = createDrawing({ picture: new Blob(), url: "", width: 10, height: 10, sharpness: 1 });
    const mark = (x: number): Mark => ({ tool: "pen", points: [{ x, y: 0 }] });
    drawing.add(mark(1));
    drawing.add(mark(2));
    drawing.undo();
    expect(drawing.marks()).toEqual([mark(1)]);
    drawing.undo();
    drawing.undo();
    expect(drawing.marks()).toEqual([]);
  });

  it("counts them in the name", () => {
    expect(markedName(1)).toBe("Picture with 1 mark");
    expect(markedName(3)).toBe("Picture with 3 marks");
  });
});
