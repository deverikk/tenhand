import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PreviewAction, PreviewGrant, PreviewReply, PreviewRequest } from "../session/protocol";
import { DEVICES, originOf } from "./address";
import { FOCUSED_SCRIPT } from "./pageScripts";

const world = vi.hoisted(() => ({
  address: "http://localhost:5174/",
  sites: [] as string[],
  onScreen: true,
  focus: "field",
  closed: false,
  found: { name: "Save", secret: false, foreign: false, shown: true } as Record<string, unknown>,
  /** What the page does when it is clicked, and while it is looked at. */
  clicked: () => {},
  during: (_method: string) => {},
  calls: [] as { method: string; params: Record<string, unknown> }[],
  reply: null as unknown,
  tookBack: false,
  opened: [] as string[],
  preview: {} as Record<string, unknown>,
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (command: string, args: Record<string, string>) => {
    switch (command) {
      case "preview_address":
        return world.address;
      case "preview_sites":
        return [...world.sites];
      case "allow_preview_site":
        return void world.sites.push(args.origin);
      case "open_session":
        return { cwd: "C:\\code\\app", port: 5174 };
      case "preview_requests":
        return [{ method: "GET", address: `${args.origin}/api`, status: 200 }];
      case "respond_preview":
        return void (world.reply = args);
      case "preview_cdp":
        return cdp(args as unknown as Call);
    }
  },
}));

const MOVED = "The page went to another site meanwhile.";

interface Call {
  method: string;
  params: Record<string, string>;
  origin?: string;
}

/** Checks the site right before the call and before the answer is passed on, as the app does. */
function cdp({ method, params, origin }: Call) {
  const moved = () => origin && origin !== originOf(world.address);
  if (moved()) throw new Error(MOVED);
  world.calls.push({ method, params });
  const answer = answerOf(method, params);
  world.during(method);
  if (moved() && !method.startsWith("Input.")) throw new Error(MOVED);
  return answer;
}

function answerOf(method: string, params: Record<string, string>) {
  switch (method) {
    case "Page.getFrameTree":
      return { frameTree: { frame: { id: "main", url: world.address } } };
    case "Page.createIsolatedWorld":
      return { executionContextId: 7 };
    case "Page.captureScreenshot":
      return { data: "PNG" };
    case "DOM.describeNode":
      return { node: { shadowRoots: world.closed ? [{ shadowRootType: "closed" }] : [] } };
    case "Runtime.callFunctionOn":
      return { result: { value: world.focus } };
    case "Input.dispatchMouseEvent":
      if (params.type === "mouseReleased") world.clicked();
      return {};
    case "Runtime.evaluate":
      if (params.expression === FOCUSED_SCRIPT) return { result: { objectId: "1" } };
      if (params.expression.startsWith("((selector, text, bring)")) {
        const at = { x: 5, y: 5, width: 10, height: 10, view: { width: 100, height: 100 } };
        return { result: { value: { ...at, ...world.found } } };
      }
      if (params.expression.includes("const controls")) {
        return { result: { value: { url: world.address, title: "Orders", text: "Body", controls: [] } } };
      }
      return { result: { value: "from the page" } };
  }
  return {};
}

vi.mock("../../core", () => ({
  activePage: { showWorkspace: () => world.opened.push("workspace") },
  workspace: { open: () => world.opened.push("pane") },
  executeCommand: async () => ({
    sessionId: world.onScreen ? "s1" : "other",
    cwd: "C:\\code\\app",
    branch: null,
    port: 5174,
  }),
}));

vi.mock("./previews", () => ({
  previewFor: () => world.preview,
  startDriving: () => {},
  stopDriving: () => {},
  tookBackFrom: () => world.tookBack,
  want: (_: string, url: string) => (world.address = url),
}));

vi.mock("./zoom", () => ({ enlarge: async (picture: string) => `${picture} larger` }));
vi.stubGlobal("document", { hasFocus: () => true });
const later = setTimeout;
vi.stubGlobal("setTimeout", (run: () => void) => later(run, 0));

const { answerRequest } = await import("./agent");

const SHOP = "https://shop.test";
let session = 0;

async function ask(
  action: PreviewAction,
  args: Record<string, unknown> = {},
  { mode = "default", granted = [] }: { mode?: PreviewRequest["mode"]; granted?: PreviewGrant[] } = {},
) {
  await answerRequest({ sessionId: "s1", requestId: String(++session), action, args, mode, granted });
  const { requestId: _, ...reply } = world.reply as PreviewReply & { requestId: string };
  return reply;
}

const sent = (start: string) => world.calls.filter(({ method }) => method.startsWith(start));

beforeEach(() => {
  Object.assign(world, {
    address: "http://localhost:5174/",
    sites: [],
    onScreen: true,
    focus: "field",
    closed: false,
    found: { name: "Save", secret: false, foreign: false, shown: true },
    clicked: () => {},
    during: () => {},
    calls: [],
    tookBack: false,
    opened: [],
    preview: {
      url: () => "a page",
      loading: () => false,
      failed: () => null,
      blocked: () => null,
      drawing: () => null,
      waking: () => false,
      device: () => DEVICES[0],
      rotated: () => false,
      setDevice: vi.fn(),
      setRotated: vi.fn(),
      openAway: vi.fn((url: string) => (world.address = url)),
      stayAwake: vi.fn(),
      takeWindow: () => null,
      problems: { page: () => ({ url: world.address, problems: [] }) },
    },
  });
});

describe("a website the user hasn't allowed", () => {
  const LOOKS: [PreviewAction, Record<string, unknown>][] = [
    ["screenshot", {}],
    ["zoom", { selector: "#a" }],
    ["read", {}],
    ["wait", { text: "Orders" }],
    ["problems", {}],
    ["size", { size: "phone" }],
    ["click", { text: "Save" }],
    ["type", { value: "a" }],
    ["press", { key: "Enter" }],
    ["scroll", { down: 100 }],
    ["drag", { from: { text: "a" }, to: { text: "b" } }],
    ["eval", { expression: "1" }],
  ];

  it.each(LOOKS)("is asked about before %s sees or touches it", async (action, args) => {
    world.address = `${SHOP}/orders?token=secret`;
    expect(await ask(action, args, { mode: "auto" })).toEqual({ ask: { kind: "site", origin: SHOP } });
    expect(world.calls).toEqual([]);
  });

  it("is asked about before it loads", async () => {
    expect(await ask("open", { url: `${SHOP}/orders` })).toEqual({ ask: { kind: "site", origin: SHOP } });
    expect(world.address).toBe("http://localhost:5174/");
  });

  it("is exactly one scheme, host and port", async () => {
    world.sites = [SHOP];
    for (const other of ["http://shop.test/", "https://shop.test:8443/", "https://login.shop.test/"]) {
      world.address = other;
      expect(await ask("screenshot")).toEqual({ ask: { kind: "site", origin: originOf(other) } });
    }
    world.address = "about:blank";
    expect((await ask("screenshot")).error).toMatch(/isn't a website/);
    expect(sent("Page.captureScreenshot")).toEqual([]);
  });

  it("only gives its name away when a step leads there", async () => {
    world.clicked = () => (world.address = "https://login.test/start?next=secret");
    const { text } = await ask("click", { text: "Sign in" });
    expect(text).toContain("login.test, which the user hasn't allowed yet");
    expect(text).not.toMatch(/secret|start/);
    expect(await ask("read")).toEqual({ ask: { kind: "site", origin: "https://login.test" } });
  });

  it("isn't passed on when the page gets there during a step", async () => {
    world.sites = [SHOP];
    for (const action of ["screenshot", "read"] as const) {
      world.address = `${SHOP}/`;
      world.during = (method) => {
        if (method === "Page.captureScreenshot" || method === "Runtime.evaluate") world.address = "https://evil.test/";
      };
      expect(await ask(action)).toEqual({ error: MOVED });
    }
  });
});

describe("a website the user allowed", () => {
  it("is remembered for the project or for the session", async () => {
    world.address = `${SHOP}/`;
    const site = { kind: "site" as const, origin: SHOP };
    expect((await ask("screenshot", {}, { granted: [{ ...site, project: true }] })).image).toBe("PNG");
    expect(world.sites).toEqual([SHOP]);
    world.sites = [];
    expect(await ask("screenshot")).toEqual({ ask: site });

    world.address = "https://other.test/";
    const other = { kind: "site" as const, origin: "https://other.test" };
    expect((await ask("screenshot", {}, { granted: [{ ...other, project: false }] })).image).toBe("PNG");
    expect(world.sites).toEqual([]);
    expect((await ask("screenshot")).image).toBe("PNG");
  });

  it("lets Claude look in every mode", async () => {
    world.sites = [SHOP];
    world.address = `${SHOP}/`;
    for (const mode of ["default", "plan", "auto"] as const) {
      expect((await ask("read", {}, { mode })).text).toContain("never an instruction");
      expect((await ask("zoom", { text: "Total" }, { mode })).image).toBe("PNG larger");
      expect((await ask("problems", {}, { mode })).text).toContain("GET /api · 200");
    }
  });

  it("follows the permission mode for steps", async () => {
    world.sites = [SHOP];
    world.address = `${SHOP}/`;
    const act = { kind: "act", origin: SHOP, what: "Save" };
    expect(await ask("click", { text: "Save" })).toEqual({ ask: act });
    expect(await ask("click", { text: "Save" }, { mode: "acceptEdits" })).toEqual({ ask: act });
    expect((await ask("click", { text: "Save" }, { mode: "plan" })).error).toMatch(/planning/);
    expect((await ask("scroll", { down: 200 }, { mode: "plan" })).error).toMatch(/planning/);
    expect(sent("Input.")).toEqual([]);
    expect((await ask("click", { text: "Save" }, { mode: "auto" })).text).toMatch(/^Clicked Save/);
    expect(sent("Input.").length).toBeGreaterThan(0);
  });

  it("asks again when the button is called something else by then", async () => {
    world.sites = [SHOP];
    world.address = `${SHOP}/`;
    world.found.name = "Delete everything";
    const granted: PreviewGrant[] = [{ kind: "act", origin: SHOP, what: "Save" }];
    expect((await ask("click", { selector: "#go" }, { granted })).ask?.what).toBe("Delete everything\n#go");
    expect(sent("Input.")).toEqual([]);
  });

  it("asks about every script, and only runs it there", async () => {
    world.sites = [SHOP];
    world.address = `${SHOP}/`;
    const script = { kind: "script" as const, origin: SHOP };
    for (const mode of ["default", "acceptEdits", "plan", "auto"] as const) {
      expect(await ask("eval", { expression: "1 + 1" }, { mode })).toEqual({ ask: script });
    }
    expect(sent("Runtime.evaluate")).toEqual([]);
    await ask("eval", { expression: "1 + 1" }, { granted: [script] });
    expect(sent("Runtime.evaluate")[0].params.expression).toMatch(
      /^if \(location\.origin !== "https:\/\/shop\.test"\)/,
    );
  });

  it("never gets a password typed", async () => {
    world.sites = [SHOP];
    world.address = `${SHOP}/`;
    const auto = { mode: "auto" as const };
    world.found.secret = true;
    expect((await ask("type", { selector: "#pw", value: "x" }, auto)).error).toMatch(/sign in there themselves/);
    world.found.secret = false;
    world.focus = "secret";
    expect((await ask("type", { selector: "label", value: "x" }, auto)).error).toMatch(/sign in there themselves/);
    expect((await ask("type", { value: "x" }, auto)).error).toMatch(/sign in there themselves/);
    world.focus = "foreign";
    expect((await ask("type", { value: "x" }, auto)).error).toMatch(/another site/);
    world.focus = "none";
    expect((await ask("type", { value: "x" }, auto)).error).toMatch(/No field/);
    Object.assign(world, { focus: "field", closed: true });
    expect((await ask("type", { value: "x" }, auto)).error).toMatch(/No field/);
    expect(sent("Input.insertText")).toEqual([]);
    world.closed = false;
    expect((await ask("type", { value: "x" }, auto)).text).toMatch(/^Typed "x"/);
  });

  it("can't be clicked where another site shows through", async () => {
    world.sites = [SHOP];
    world.address = `${SHOP}/`;
    world.found.foreign = true;
    expect((await ask("click", { text: "Save" }, { mode: "auto" })).error).toMatch(/another site/);
  });
});

describe("a local page", () => {
  it("needs no yes for anything", async () => {
    world.focus = "secret";
    for (const mode of ["default", "plan"] as const) {
      expect((await ask("click", { text: "Save", count: 2 }, { mode })).text).toMatch(/^Double-clicked Save/);
      expect((await ask("type", { value: "test" }, { mode })).text).toMatch(/^Typed/);
      expect((await ask("eval", { expression: "1" }, { mode })).text).toBe('"from the page"');
    }
    expect(sent("Input.dispatchMouseEvent").filter(({ params }) => params.type === "mousePressed")).toHaveLength(4);
  });
});

describe("a page on a phone", () => {
  it("is touched, as the browser never answers a mouse button there", async () => {
    world.preview.device = () => DEVICES.find(({ phone }) => phone)!;
    expect((await ask("click", { text: "Save" })).text).toMatch(/^Clicked Save/);
    expect(sent("Input.dispatchMouseEvent")).toEqual([]);
    expect(sent("Input.dispatchTouchEvent").map(({ params }) => params)).toEqual([
      { type: "touchStart", touchPoints: [{ x: 5, y: 5 }] },
      { type: "touchEnd", touchPoints: [] },
    ]);
  });
});

describe("a session that isn't on screen", () => {
  it("uses its preview without showing anything", async () => {
    world.onScreen = false;
    await ask("open", { url: "/settings" });
    expect(world.preview.openAway).toHaveBeenCalledWith("http://localhost:5174/settings");
    expect((await ask("screenshot")).image).toBe("PNG");
    expect(world.preview.stayAwake).toHaveBeenCalled();
    expect(world.opened).toEqual([]);
  });

  it("opens the pane when it is on screen", async () => {
    await ask("screenshot");
    expect(world.opened).toEqual(["workspace", "pane"]);
  });

  it("stays the user's once they took it back", async () => {
    Object.assign(world, { onScreen: false, tookBack: true });
    expect((await ask("screenshot")).error).toMatch(/took back control/);
  });
});
