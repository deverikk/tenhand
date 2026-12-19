import { createEffect, createRoot } from "solid-js";
import { invoke } from "@tauri-apps/api/core";
import { activePage, executeCommand, workspace } from "../../core";
import type { SessionPlace } from "../session/feature";
import type { PreviewReply, PreviewRequest } from "../session/protocol";
import { isLocal, resolveAddress } from "./address";
import { previewFor, startDriving, stopDriving, tookBackFrom, want, type SessionPreview } from "./previews";

const LOAD_MS = 20_000;
const SETTLE_MS = 300;
const TEXT_LIMIT = 20_000;

class Refused extends Error {}

const KEYS: Record<string, { code: string; keyCode: number; text?: string }> = {
  Enter: { code: "Enter", keyCode: 13, text: "\r" },
  Tab: { code: "Tab", keyCode: 9 },
  Escape: { code: "Escape", keyCode: 27 },
  Backspace: { code: "Backspace", keyCode: 8 },
  Delete: { code: "Delete", keyCode: 46 },
  ArrowUp: { code: "ArrowUp", keyCode: 38 },
  ArrowDown: { code: "ArrowDown", keyCode: 40 },
  ArrowLeft: { code: "ArrowLeft", keyCode: 37 },
  ArrowRight: { code: "ArrowRight", keyCode: 39 },
};

const VISIBLE = `(el) => {
  const r = el.getBoundingClientRect();
  const s = getComputedStyle(el);
  return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
}`;

const LABEL = `(el) => (el.innerText || el.value || el.getAttribute("aria-label") || el.getAttribute("placeholder") || el.title || "").trim().replace(/\\s+/g, " ")`;

const findScript = (selector?: string, text?: string) => `((selector, text) => {
  const visible = ${VISIBLE};
  const label = ${LABEL};
  let el = null;
  if (selector) el = document.querySelector(selector);
  else if (text) {
    const want = text.trim().toLowerCase();
    const named = (c) => label(c).toLowerCase();
    const candidates = [...document.querySelectorAll('button, a, input, textarea, select, label, summary, [role=button], [role=link], [role=tab], [role=menuitem], [role=checkbox], [onclick]')].filter(visible);
    el = candidates.find((c) => named(c) === want) || candidates.find((c) => named(c).includes(want))
      || [...document.querySelectorAll("body *")].filter(visible).find((c) => c.children.length === 0 && c.textContent.trim().toLowerCase() === want)
      || null;
  }
  if (!el) return { error: selector ? "Nothing matches " + selector : 'Nothing visible says "' + text + '"' };
  el.scrollIntoView({ block: "center", inline: "center" });
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, name: (label(el) || el.tagName.toLowerCase()).slice(0, 60) };
})(${JSON.stringify(selector ?? null)}, ${JSON.stringify(text ?? null)})`;

// A brass ring where Claude clicks, drawn in the page since the preview sits above the app.
const ringScript = (x: number, y: number) => `((x, y) => {
  const ring = document.createElement("div");
  ring.style.cssText = "position:fixed;left:" + (x - 14) + "px;top:" + (y - 14) + "px;width:28px;height:28px;border:2px solid #b8893a;border-radius:50%;pointer-events:none;z-index:2147483647;transition:opacity .6s,transform .6s";
  document.documentElement.appendChild(ring);
  requestAnimationFrame(() => { ring.style.opacity = "0"; ring.style.transform = "scale(1.6)"; });
  setTimeout(() => ring.remove(), 700);
})(${x}, ${y})`;

const READ_SCRIPT = `(() => {
  const visible = ${VISIBLE};
  const label = ${LABEL};
  const selector = (el) => {
    if (el.id) return "#" + CSS.escape(el.id);
    for (const attr of ["data-testid", "name", "aria-label"]) {
      const value = el.getAttribute(attr);
      if (value) return el.tagName.toLowerCase() + "[" + attr + '="' + value.replace(/"/g, '\\\\"') + '"]';
    }
    return null;
  };
  const controls = [...document.querySelectorAll('a[href], button, input, textarea, select, [role=button], [role=link], [role=tab], [role=checkbox], [contenteditable=true]')]
    .filter(visible).slice(0, 150).map((el) => {
      const kind = el.getAttribute("role") || el.tagName.toLowerCase() + (el.tagName === "INPUT" ? "[" + el.type + "]" : "");
      const where = el.tagName === "A" ? " -> " + el.getAttribute("href") : "";
      const found = selector(el);
      return kind + ' "' + label(el).slice(0, 80) + '"' + where + (found ? "  " + found : "");
    });
  return { url: location.href, title: document.title, text: (document.body ? document.body.innerText : ""), controls };
})()`;

function waitFor(check: () => boolean, ms: number): Promise<boolean> {
  return new Promise((resolve) =>
    createRoot((dispose) => {
      const finish = (ok: boolean) => {
        clearTimeout(timer);
        queueMicrotask(dispose);
        resolve(ok);
      };
      const timer = setTimeout(() => finish(false), ms);
      createEffect(() => check() && finish(true));
    }),
  );
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function cdp<T = Record<string, unknown>>(sessionId: string, method: string, params: object = {}) {
  return invoke<T>("preview_cdp", { id: sessionId, method, params });
}

async function evaluate<T>(sessionId: string, expression: string): Promise<T> {
  const answer = await cdp<{
    result?: { value?: T };
    exceptionDetails?: { exception?: { description?: string }; text?: string };
  }>(sessionId, "Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (answer.exceptionDetails) {
    throw new Refused(
      answer.exceptionDetails.exception?.description ?? answer.exceptionDetails.text ?? "The script failed",
    );
  }
  return answer.result?.value as T;
}

// Input Tenhand sends is marked, so the page doesn't mistake it for the user taking over.
async function asTenhand(sessionId: string, send: () => Promise<unknown>) {
  await evaluate(sessionId, "window.__tenhandDriving = true");
  try {
    await send();
  } finally {
    await evaluate(sessionId, "window.__tenhandDriving = false").catch(() => {});
  }
}

async function onScreen(sessionId: string): Promise<{ place: SessionPlace; preview: SessionPreview }> {
  if (tookBackFrom(sessionId)) {
    throw new Refused("The user took back control of the preview. Ask them before using it again.");
  }
  const place = await executeCommand<SessionPlace | null>("session.place");
  if (place?.sessionId !== sessionId) {
    throw new Refused("The preview only works while this session is on screen in Tenhand. Ask the user to open it.");
  }
  activePage.showWorkspace();
  workspace.open("preview");
  return { place, preview: previewFor(sessionId) };
}

async function loaded(sessionId: string) {
  const { preview } = await onScreen(sessionId);
  const url = preview.url();
  if (!url) throw new Refused("The preview isn't open yet. Use preview_open first.");
  if (!isLocal(url)) throw new Refused(`${url} isn't the session's dev server, so it can't be driven.`);
  await waitFor(() => !preview.waking(), 3000);
  return preview;
}

async function target(sessionId: string, args: Record<string, unknown>) {
  const selector = typeof args.selector === "string" ? args.selector : undefined;
  const text = typeof args.text === "string" ? args.text : undefined;
  if (!selector && !text) return null;
  const found = await evaluate<{ x: number; y: number; name: string } | { error: string }>(
    sessionId,
    findScript(selector, text),
  );
  if ("error" in found) throw new Refused(found.error);
  return found;
}

async function click(sessionId: string, x: number, y: number) {
  await evaluate(sessionId, ringScript(x, y)).catch(() => {});
  await asTenhand(sessionId, async () => {
    await cdp(sessionId, "Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    await cdp(sessionId, "Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
    await cdp(sessionId, "Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
  });
}

async function press(sessionId: string, key: string) {
  const info = KEYS[key];
  if (!info) throw new Refused(`${key} isn't a key the preview can press`);
  const event = { key, code: info.code, windowsVirtualKeyCode: info.keyCode, nativeVirtualKeyCode: info.keyCode };
  await asTenhand(sessionId, async () => {
    await cdp(sessionId, "Input.dispatchKeyEvent", {
      type: "keyDown",
      ...event,
      ...(info.text && { text: info.text }),
    });
    await cdp(sessionId, "Input.dispatchKeyEvent", { type: "keyUp", ...event });
  });
}

const where = (preview: SessionPreview) => `The page is now at ${preview.url() ?? "an unknown address"}.`;

async function perform(request: PreviewRequest): Promise<PreviewReply> {
  const { sessionId, action, args } = request;
  switch (action) {
    case "open": {
      const { place, preview } = await onScreen(sessionId);
      const home = place.port ? `http://localhost:${place.port}/` : null;
      const asked = typeof args.url === "string" ? args.url : "";
      const url = asked ? resolveAddress(asked, preview.url() ?? home) : home;
      if (!url) throw new Refused(asked ? `${asked} isn't an address` : "This session has no dev server port.");
      if (!isLocal(url)) throw new Refused(`${url} isn't on localhost, so it can't be driven.`);
      startDriving(sessionId, `Opening ${new URL(url).pathname}`);
      want(sessionId, url);
      await waitFor(() => preview.loading(), 3000);
      await waitFor(() => !preview.loading(), LOAD_MS);
      if (preview.failed()) throw new Refused(`Nothing is running at ${url}. Start the dev server first.`);
      if (preview.blocked()) throw new Refused(`${url} can't open in the preview.`);
      const title = await evaluate<string>(sessionId, "document.title").catch(() => "");
      return { text: `Opened ${preview.url() ?? url}${title ? ` ("${title}")` : ""}.` };
    }
    case "screenshot": {
      const preview = await loaded(sessionId);
      startDriving(sessionId, "Taking a screenshot");
      const shot = await cdp<{ data: string }>(sessionId, "Page.captureScreenshot", { format: "png" });
      return { image: shot.data, text: `Screenshot of ${preview.url()}.` };
    }
    case "read": {
      await loaded(sessionId);
      startDriving(sessionId, "Reading the page");
      const page = await evaluate<{ url: string; title: string; text: string; controls: string[] }>(
        sessionId,
        READ_SCRIPT,
      );
      const text = page.text.length > TEXT_LIMIT ? `${page.text.slice(0, TEXT_LIMIT)}\n…(cut)` : page.text;
      return {
        text: [
          `${page.title || "Untitled"} — ${page.url}`,
          "",
          "Controls (kind, label, selector):",
          ...(page.controls.length ? page.controls : ["(none)"]),
          "",
          "Visible text:",
          text,
        ].join("\n"),
      };
    }
    case "click": {
      const preview = await loaded(sessionId);
      const found = await target(sessionId, args);
      if (!found) throw new Refused("Pass a selector or the element's text.");
      startDriving(sessionId, `Clicking ${found.name}`);
      await click(sessionId, found.x, found.y);
      await sleep(SETTLE_MS);
      return { text: `Clicked ${found.name}. ${where(preview)}` };
    }
    case "type": {
      const preview = await loaded(sessionId);
      const value = typeof args.value === "string" ? args.value : "";
      const found = await target(sessionId, args);
      startDriving(sessionId, found ? `Typing into ${found.name}` : "Typing");
      if (found) await click(sessionId, found.x, found.y);
      await asTenhand(sessionId, () => cdp(sessionId, "Input.insertText", { text: value }));
      if (args.submit === true) await press(sessionId, "Enter");
      await sleep(SETTLE_MS);
      return { text: `Typed ${JSON.stringify(value)}${found ? ` into ${found.name}` : ""}. ${where(preview)}` };
    }
    case "press": {
      const preview = await loaded(sessionId);
      const key = typeof args.key === "string" ? args.key : "";
      startDriving(sessionId, `Pressing ${key}`);
      await press(sessionId, key);
      await sleep(SETTLE_MS);
      return { text: `Pressed ${key}. ${where(preview)}` };
    }
    case "eval": {
      await loaded(sessionId);
      startDriving(sessionId, "Running a script");
      const value = await evaluate<unknown>(sessionId, String(args.expression ?? ""));
      const text = value === undefined ? "undefined" : JSON.stringify(value, null, 2);
      return { text: text.length > TEXT_LIMIT ? `${text.slice(0, TEXT_LIMIT)}\n…(cut)` : text };
    }
  }
}

/** Does what Claude asked of the session's preview, in front of the user, and answers the sidecar. */
export async function answerRequest(request: PreviewRequest) {
  let reply: PreviewReply;
  try {
    reply = await perform(request);
  } catch (error) {
    reply = { error: error instanceof Error ? error.message : String(error) };
  } finally {
    stopDriving(request.sessionId);
  }
  await invoke("respond_preview", { requestId: request.requestId, ...reply }).catch((error) =>
    console.error("[preview] could not answer Claude", error),
  );
}
