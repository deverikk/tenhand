import { describe, expect, it } from "vitest";
import { askAbout, compile, missingIn, pageOf, partsFor, readTrouble, runScripts } from "./react";

const code = async (source: string, name = "Usage.tsx") => {
  const compiled = await compile(name, source);
  if (!("code" in compiled)) throw new Error(compiled.message);
  return compiled.code;
};

describe("compile", () => {
  it("keeps every line where it was", async () => {
    const source =
      'import { useState } from "react";\nimport type { Thing } from "./types";\n\ninterface Props {\n  a: number;\n}\nexport default function Usage(props: Props) {\n  const [n] = useState<number>(1);\n  return <b>{n}</b>;\n}\n';
    const out = await code(source);
    expect(out.split("\n")[8]).toContain("return ");
    expect(out.split("\n")).toHaveLength(source.split("\n").length);
    expect(missingIn(out)).toBeNull();
  });

  it("says on which line it can't be read", async () => {
    expect(await compile("a.jsx", "const a = 1;\nconst b = <div>;\n")).toMatchObject({ line: expect.any(Number) });
  });

  it("knows which parts to load and what isn't there", async () => {
    expect(partsFor(await code('import { X } from "lucide-react"; export default () => <X />;'))).toEqual([
      "react",
      "lucide",
    ]);
    expect(missingIn(await code('import * as three from "three"; export default () => three.a;'))).toBe("three");
  });
});

describe("runScripts", () => {
  it("runs the component, and a name can't break out", async () => {
    const [, script] = runScripts(3, 'a"b.tsx', await code("export default function A() { return null; }"));
    let got: unknown[] = [];
    new Function("showArtifact", script)((...args: unknown[]) => (got = args));
    const module = { exports: {} as Record<string, unknown> };
    (got[2] as (...args: unknown[]) => void)(null, module, module.exports);
    expect(got.slice(0, 2)).toEqual([3, 'a"b.tsx']);
    expect(module.exports.default).toBeTypeOf("function");
  });
});

describe("pageOf", () => {
  it("is one page whose scripts end where they should", async () => {
    const page = await pageOf("Usage.tsx", 'export default () => <p title="</script>">hi</p>;');
    expect(page.match(/<\/script>/g)).toHaveLength(3);
    expect(page).not.toMatch(/\ssrc=|https?:\/\/(?!react\.dev|www\.w3\.org)/);
  }, 60_000);

  it("refuses what couldn't work on its own", async () => {
    await expect(pageOf("a.tsx", 'import x from "three"; export default x;')).rejects.toThrow("three");
  });
});

describe("readTrouble", () => {
  it("takes only what it knows from the frame", () => {
    expect(readTrouble({ message: { a: 1 }, line: "4", missing: 5 })).toEqual({
      message: "It stopped without saying why",
      line: null,
      missing: null,
      showing: false,
    });
    expect(askAbout("a.tsx", readTrouble({ message: "x is not defined", line: 4 }))).toContain(
      "Line 4: x is not defined",
    );
  });
});
