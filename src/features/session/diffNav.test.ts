import { createRoot, createSignal } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { commentStops, createDiffNav, diffKeyAction, fileAfter, type DiffHandle } from "./diffNav";
import type { Thread } from "./comments";
import type { ChangedFile } from "./review";

const file = (path: string): ChangedFile => ({
  path,
  oldPath: null,
  status: "M",
  added: 1,
  removed: 0,
  similarity: null,
});
const press = (key: string, held: Partial<Record<"shiftKey" | "ctrlKey" | "altKey" | "metaKey", boolean>> = {}) => ({
  key,
  shiftKey: false,
  ctrlKey: false,
  altKey: false,
  metaKey: false,
  ...held,
});
const thread = (key: string, line: number): Thread => ({
  kind: "external",
  key,
  side: "new",
  line,
  version: "",
  order: 0,
});

describe("diffKeyAction", () => {
  it("reads single keys and F7", () => {
    expect(diffKeyAction(press("j"))).toBe("nextChange");
    expect(diffKeyAction(press("J"))).toBe("nextChange");
    expect(diffKeyAction(press("F7", { shiftKey: true }))).toBe("previousChange");
    expect(diffKeyAction(press("?", { shiftKey: true }))).toBe("help");
  });

  it("leaves shortcuts with a modifier alone", () => {
    expect(diffKeyAction(press("c", { ctrlKey: true }))).toBeUndefined();
    expect(diffKeyAction(press("N", { shiftKey: true }))).toBeUndefined();
    expect(diffKeyAction(press("]", { ctrlKey: true, altKey: true }))).toBeUndefined();
  });

  it("takes a bracket typed with AltGr", () => {
    const altGr = { ...press("]", { ctrlKey: true, altKey: true }), getModifierState: () => true };
    expect(diffKeyAction(altGr)).toBe("nextFile");
  });
});

describe("fileAfter", () => {
  const files = ["a.ts", "b.ts", "package-lock.json", "c.ts"].map(file);

  it("skips generated and viewed files both ways", () => {
    expect(fileAfter(files, "b.ts", "next", () => false)?.path).toBe("c.ts");
    expect(fileAfter(files, "a.ts", "next", (one) => one.path === "b.ts")?.path).toBe("c.ts");
    expect(fileAfter(files, "c.ts", "previous", () => false)?.path).toBe("b.ts");
    expect(fileAfter(files, "a.ts", "previous", () => false)).toBeUndefined();
  });
});

describe("commentStops", () => {
  it("goes by file, then by line, without the one being written", () => {
    const threads: Record<string, Thread[]> = {
      "b.ts": [thread("late", 9), thread("early", 2)],
      "a.ts": [thread("first", 5), { kind: "draft", target: { side: "new", line: 1, endLine: 1, snippet: "" } }],
    };
    expect(commentStops(["a.ts", "b.ts"].map(file), (path) => threads[path])).toEqual([
      { key: "xfirst", file: "a.ts" },
      { key: "xearly", file: "b.ts" },
      { key: "xlate", file: "b.ts" },
    ]);
  });
});

describe("createDiffNav", () => {
  afterEach(() => vi.useRealTimers());

  const setup = () => {
    vi.useFakeTimers();
    return createRoot((dispose) => {
      const files = ["a.ts", "b.ts"].map(file);
      const [selected, select] = createSignal<string | null>("a.ts");
      const viewed = new Set<string>();
      const went: string[] = [];
      const nav = createDiffNav({
        files: () => files,
        selected,
        select,
        isViewed: (one) => viewed.has(one.path),
        markViewed: (one) => viewed.add(one.path),
        comments: () => [{ key: "c1", file: "b.ts" }],
      });
      const show = (changes: number): DiffHandle => {
        const name = selected();
        const handle: DiffHandle = {
          count: () => changes,
          go: (index) => went.push(`${name}:${index}`),
          comment: (index) => went.push(`comment ${index}`),
          toThread: (key) => went.push(`thread ${key}`),
        };
        nav.attach(handle);
        return handle;
      };
      return { nav, show, went, selected, viewed, dispose };
    });
  };

  it("walks through the changes and on into the next file", () => {
    const { nav, show, went, selected, dispose } = setup();
    const first = show(2);
    nav.change("next");
    nav.change("next");
    nav.change("next");
    expect(selected()).toBe("b.ts");
    nav.detach(first);
    show(1);
    expect(went).toEqual(["a.ts:0", "a.ts:1", "b.ts:0"]);
    nav.change("next");
    expect(nav.notice()).toBe("That was the last change");
    expect(selected()).toBe("b.ts");
    vi.runAllTimers();
    expect(nav.notice()).toBe("");
    dispose();
  });

  it("goes back to the last change of the file before", () => {
    const { nav, show, went, dispose } = setup();
    const first = show(3);
    nav.file("next");
    nav.detach(first);
    const second = show(1);
    nav.change("previous");
    nav.detach(second);
    show(3);
    expect(went).toEqual(["b.ts:0", "a.ts:2"]);
    dispose();
  });

  it("doesn't skip a file that is still being read", () => {
    const { nav, selected, dispose } = setup();
    nav.setLoading(true);
    nav.change("next");
    expect(selected()).toBe("a.ts");
    dispose();
  });

  it("opens the file of the next comment", () => {
    const { nav, show, went, selected, dispose } = setup();
    const first = show(1);
    nav.comment("next");
    expect(selected()).toBe("b.ts");
    nav.detach(first);
    show(1);
    expect(went).toEqual(["thread c1"]);
    nav.comment("next");
    expect(nav.notice()).toBe("That was the last comment");
    dispose();
  });

  it("marks a file viewed and moves on", () => {
    const { nav, show, viewed, selected, dispose } = setup();
    show(1);
    nav.viewed();
    expect([...viewed]).toEqual(["a.ts"]);
    expect(selected()).toBe("b.ts");
    dispose();
  });
});
