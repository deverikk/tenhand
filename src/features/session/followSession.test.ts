import { createRoot, createSignal } from "solid-js";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const A = "C:\\code\\Tenhand";
const B = "C:\\code\\site";

let core: typeof import("../../core/pages");
let currentProject: typeof import("./folderState").currentProject;
let followSession: typeof import("./followSession").followSession;
let dispose = () => {};

beforeAll(async () => {
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
  core = await import("../../core/pages");
  ({ currentProject } = await import("./folderState"));
  ({ followSession } = await import("./followSession"));
  core.pages.register({ id: "board", title: "Board", component: () => null });
  core.pages.register({ id: "board.card", title: "Card", component: () => null, aboveWorkspace: true });
});

beforeEach(() => {
  core.activePage.showWorkspace();
  currentProject.set(A);
});
afterEach(() => dispose());

const open = (folder: string | null, startsActive = true) =>
  createRoot((end) => {
    dispose = end;
    const [active, setActive] = createSignal(startsActive);
    const [known, setKnown] = createSignal(folder);
    return { follow: followSession({ active, folder: known }), setActive, setKnown };
  });

describe("following the session in use", () => {
  it("leaves the project picked on a full page alone", () => {
    open(A);
    core.activePage.set("board");
    currentProject.set(B);
    expect(currentProject.folder()).toBe(B);
  });

  it("doesn't take the project back when the chat is rebuilt behind the page", () => {
    core.activePage.set("board");
    currentProject.set(B);
    const { follow } = open(A);
    follow(A);
    expect(currentProject.folder()).toBe(B);
  });

  it("goes back to the session's project with the session", () => {
    core.activePage.set("board");
    currentProject.set(B);
    open(A);
    core.activePage.showWorkspace();
    expect(currentProject.folder()).toBe(A);
  });

  it("follows a session shown under a bar", () => {
    core.activePage.set("board");
    currentProject.set(B);
    open(A);
    core.activePage.set("board.card");
    expect(currentProject.folder()).toBe(A);
  });

  it("waits for a session that is still opening", () => {
    core.activePage.set("board");
    currentProject.set(B);
    const { follow } = open(null);
    core.activePage.showWorkspace();
    expect(currentProject.folder()).toBe(B);
    follow(A);
    expect(currentProject.folder()).toBe(A);
  });

  it("follows the side in use of two", () => {
    const { follow, setActive } = open(B, false);
    follow(B);
    expect(currentProject.folder()).toBe(A);
    setActive(true);
    expect(currentProject.folder()).toBe(B);
  });
});
