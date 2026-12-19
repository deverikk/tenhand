import { randomUUID } from "node:crypto";
import { tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import type { PreviewAction, PreviewReply, PreviewRequest } from "./protocol.ts";

const TIMEOUT_MS = 60_000;

interface Pending {
  sessionId: string;
  answer(reply: PreviewReply): void;
}

const pending = new Map<string, Pending>();

export const PREVIEW_TOOLS = ["open", "screenshot", "read", "click", "type", "press", "eval"].map(
  (action) => `mcp__tenhand__preview_${action}`,
);

/** The app's answer to a request, by its id. Returns false for one nobody is waiting on. */
export function answerPreview(requestId: string, reply: PreviewReply): boolean {
  const waiting = pending.get(requestId);
  waiting?.answer(reply);
  return waiting !== undefined;
}

/** Ends the session's open requests, as when it stops. */
export function cancelPreview(sessionId: string) {
  for (const waiting of [...pending.values()]) {
    if (waiting.sessionId === sessionId) waiting.answer({ error: "The session stopped." });
  }
}

export function askPreview(
  emit: (request: PreviewRequest) => void,
  sessionId: string,
  action: PreviewAction,
  args: Record<string, unknown>,
): Promise<PreviewReply> {
  const requestId = randomUUID();
  return new Promise((resolve) => {
    const timer = setTimeout(() => answer({ error: "The preview didn't answer in time." }), TIMEOUT_MS);
    const answer = (reply: PreviewReply) => {
      clearTimeout(timer);
      pending.delete(requestId);
      resolve(reply);
    };
    pending.set(requestId, { sessionId, answer });
    emit({ sessionId, requestId, action, args });
  });
}

type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };

export function toResult(reply: PreviewReply): { content: Content[]; isError?: boolean } {
  if (reply.error) return { content: [{ type: "text", text: reply.error }], isError: true };
  const content: Content[] = [];
  if (reply.image) content.push({ type: "image", data: reply.image, mimeType: "image/png" });
  content.push({ type: "text", text: reply.text ?? "Done." });
  return { content };
}

const KEYS = [
  "Enter",
  "Tab",
  "Escape",
  "Backspace",
  "Delete",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
] as const;

const TARGET = {
  selector: z.string().optional().describe("A CSS selector for the element."),
  text: z.string().optional().describe("Visible text of a button, link or label to find the element by."),
};

/**
 * Tools for the session's preview pane. The app does the work and the user watches it happen;
 * only the session's own local dev server can be driven.
 */
export function previewTools(sessionId: string, emit: (request: PreviewRequest) => void) {
  const run = (action: PreviewAction) => async (args: Record<string, unknown>) =>
    toResult(await askPreview(emit, sessionId, action, args));
  const annotations = { openWorldHint: false };
  return [
    tool(
      "preview_open",
      "Open the session's dev server in Tenhand's preview pane, or a page on it. Pass a path like /settings or a full localhost address; with nothing, it opens the dev server's home. Waits for the page to load. Only local addresses can be driven.",
      { url: z.string().optional().describe("A path on the dev server, or a localhost address.") },
      run("open"),
      { annotations },
    ),
    tool("preview_screenshot", "Take a screenshot of what the preview pane shows right now.", {}, run("screenshot"), {
      annotations: { ...annotations, readOnlyHint: true },
    }),
    tool(
      "preview_read",
      "Read the page in the preview: its address, title, visible text, and the buttons, links and fields you can use, with a selector for each.",
      {},
      run("read"),
      { annotations: { ...annotations, readOnlyHint: true } },
    ),
    tool(
      "preview_click",
      "Click an element in the preview, found by a CSS selector or by its visible text. The user sees a ring where you click.",
      TARGET,
      run("click"),
      { annotations },
    ),
    tool(
      "preview_type",
      "Type text into the preview: into the element found by selector or text, or else into whatever has focus. Set submit to press Enter afterwards.",
      {
        ...TARGET,
        value: z.string().describe("The text to type."),
        submit: z.boolean().optional().describe("Press Enter after typing."),
      },
      run("type"),
      { annotations },
    ),
    tool(
      "preview_press",
      "Press a key in the preview, such as Enter, Tab or Escape.",
      { key: z.enum(KEYS) },
      run("press"),
      { annotations },
    ),
    tool(
      "preview_eval",
      "Run a JavaScript expression in the preview's page and get its value back as JSON. Promises are awaited. Use it to inspect state or console output, not to fake user input.",
      { expression: z.string() },
      run("eval"),
      { annotations },
    ),
  ];
}
