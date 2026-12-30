import { createEffect, createRoot } from "solid-js";
import { invoke } from "@tauri-apps/api/core";
import { originOf } from "./address";
import { FOCUS_KIND, FOCUSED_SCRIPT, type FocusKind } from "./pageScripts";

/** Something the page or the preview can't do, said in words Claude can use. */
export class Refused extends Error {}

/** With `origin`, only while the page is on that site. */
export const cdp = <T = Record<string, unknown>>(
  sessionId: string,
  method: string,
  params: object = {},
  origin?: string,
) => invoke<T>("preview_cdp", { id: sessionId, method, params, origin });

interface Answer<T> {
  result?: { value?: T; objectId?: string };
  exceptionDetails?: { exception?: { description?: string }; text?: string };
}

async function run<T>(sessionId: string, params: object, origin?: string) {
  const answer = await cdp<Answer<T>>(sessionId, "Runtime.evaluate", { awaitPromise: true, ...params }, origin);
  if (answer.exceptionDetails) {
    throw new Refused(
      answer.exceptionDetails.exception?.description ?? answer.exceptionDetails.text ?? "The script failed",
    );
  }
  return answer.result;
}

/** Runs a script in the page and gives back what it comes to. */
export async function evaluate<T>(sessionId: string, expression: string, origin?: string): Promise<T> {
  return (await run<T>(sessionId, { expression, returnByValue: true }, origin))?.value as T;
}

/** A place in the page for Tenhand's own scripts, which the page's scripts can't reach or change. */
async function ownWorld(sessionId: string, origin: string) {
  const { frameTree } = await cdp<{ frameTree: { frame: { id: string; url: string } } }>(
    sessionId,
    "Page.getFrameTree",
    {},
    origin,
  );
  const { id, url } = frameTree.frame;
  if (originOf(url) !== origin) throw new Refused("The page isn't ready. Try again in a moment.");
  const world = { frameId: id, worldName: "tenhand" };
  return (await cdp<{ executionContextId: number }>(sessionId, "Page.createIsolatedWorld", world, origin))
    .executionContextId;
}

/** Runs one of Tenhand's own scripts on a page of `origin`, out of the page's reach. */
export async function inPage<T>(sessionId: string, origin: string, expression: string): Promise<T> {
  const contextId = await ownWorld(sessionId, origin);
  return (await run<T>(sessionId, { expression, contextId, returnByValue: true }, origin))?.value as T;
}

/** What gets the keys on a page of `origin`. Anything that can't be looked into counts as nothing. */
export async function focusOn(sessionId: string, origin: string): Promise<FocusKind> {
  const contextId = await ownWorld(sessionId, origin);
  const objectId = (await run(sessionId, { expression: FOCUSED_SCRIPT, contextId }, origin))?.objectId;
  if (!objectId) return "none";
  const { node } = await cdp<{ node: { shadowRoots?: { shadowRootType?: string }[] } }>(
    sessionId,
    "DOM.describeNode",
    { objectId },
    origin,
  );
  if (node.shadowRoots?.some(({ shadowRootType }) => shadowRootType === "closed")) return "none";
  const { result } = await cdp<Answer<FocusKind>>(
    sessionId,
    "Runtime.callFunctionOn",
    { objectId, functionDeclaration: FOCUS_KIND, returnByValue: true },
    origin,
  );
  return result?.value ?? "none";
}

/** A picture of what the page shows, at the size it has on the screen. */
export async function takePicture(sessionId: string): Promise<Blob> {
  const { data } = await cdp<{ data: string }>(sessionId, "Page.captureScreenshot", { format: "png" });
  return new Blob([Uint8Array.from(atob(data), (char) => char.charCodeAt(0))], { type: "image/png" });
}

/** Waits until `check` holds. False when that takes longer than `ms`. */
export function waitFor(check: () => boolean, ms: number): Promise<boolean> {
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
