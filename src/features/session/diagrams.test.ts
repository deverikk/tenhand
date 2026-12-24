import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  vi.stubGlobal("document", { documentElement: { dataset: { theme: "dark" } } });
  vi.stubGlobal(
    "MutationObserver",
    class {
      observe() {}
    },
  );
});

const { drawDiagram, isDrawing, shadeFor, svgFile } = await import("./diagrams");

describe("diagrams in replies", () => {
  it("draws one with a size and colours any program can read", async () => {
    const drawn = await drawDiagram("flowchart LR\n  A[Net] --> B{Tax?}", "light");
    if (!isDrawing(drawn)) throw new Error(drawn.reason);
    expect(drawn.svg).toMatch(new RegExp(`^<svg[^>]* width="${Math.ceil(drawn.width)}"`));
    expect(drawn.svg).not.toMatch(/var\(|foreignObject|<script/);
    expect(svgFile(drawn)).toContain('style="background:#ffffff;');
  });

  it("says which line is wrong", async () => {
    const drawn = await drawDiagram("flowchart LR\n  A --> B\n  C[Net --> D", "light");
    expect(drawn).toMatchObject({ line: 3 });
    expect(await drawDiagram("something else", "light")).toMatchObject({ line: null });
  });

  it("keeps what a label says from becoming a script", async () => {
    const drawn = await drawDiagram('flowchart LR\n  A["<script>x</script><img src=x onerror=y>"]', "light");
    if (isDrawing(drawn)) expect(drawn.svg).not.toMatch(/<script|<img/);
  });

  it("keeps a light background for a diagram's own colours", () => {
    expect(shadeFor("flowchart LR\n  A --> B", "dark")).toBe("dark");
    expect(shadeFor("flowchart LR\n  classDef hot fill:#f00", "dark")).toBe("light");
    expect(shadeFor("%%{init: {'theme': 'forest'}}%%\nflowchart LR", "dark")).toBe("light");
  });
});
