import { createEffect, createRoot } from "solid-js";
import { invoke } from "@tauri-apps/api/core";

/** Something the page or the preview can't do, said in words Claude can use. */
export class Refused extends Error {}

export const cdp = <T = Record<string, unknown>>(sessionId: string, method: string, params: object = {}) =>
  invoke<T>("preview_cdp", { id: sessionId, method, params });

/** Runs a script in the page and gives back what it comes to. */
export async function evaluate<T>(sessionId: string, expression: string): Promise<T> {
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
