import { tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { AppRequests } from "./appRequests.ts";
import { denialMessage } from "./denial.ts";
import {
  PREVIEW_ACTIONS,
  type PermissionMode,
  type PreviewAction,
  type PreviewAsk,
  type PreviewGrant,
  type PreviewReply,
  type PreviewRequest,
} from "./protocol.ts";
import { siteName } from "./sites.ts";
import type { AskUser, OwnAsk } from "./terminals.ts";

const TIMEOUT_MS = 60_000;
const MOST_ASKS = 6;
const LONGEST_WAIT = 30;

const toolName = (action: PreviewAction) => `mcp__tenhand__preview_${action}`;

/** Claude Code never asks about these: on a website they ask the user themselves. */
export const PREVIEW_TOOLS = PREVIEW_ACTIONS.map(toolName);

export const previewRequests = new AppRequests<PreviewReply>("The preview didn't answer in time.", TIMEOUT_MS);

type Asked = Pick<PreviewRequest, "action" | "args" | "mode" | "granted">;

export function askPreview(
  emit: (request: PreviewRequest) => void,
  sessionId: string,
  asked: Asked,
): Promise<PreviewReply> {
  return previewRequests.ask(sessionId, (requestId) => emit({ sessionId, requestId, ...asked }));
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

const VERBS: Partial<Record<PreviewAction, string>> = { press: "press a key" };

/** What the user reads before they say yes. The page's own words only stand below the question. */
export function previewCard(action: PreviewAction, args: Record<string, unknown>, ask: PreviewAsk): OwnAsk {
  const site = siteName(ask.origin);
  const card = { toolName: toolName(action), preview: ask.kind };
  switch (ask.kind) {
    case "site":
      return {
        ...card,
        input: { site: ask.origin },
        title: `Let Claude use ${site}?`,
        description: "In this session's preview. It can do what you can do there while you're signed in.",
      };
    case "script":
      return {
        ...card,
        input: { script: String(args.expression ?? "") },
        title: `Run a script on ${site}?`,
        description: "A script can do everything you can do there.",
      };
    case "act":
      return {
        ...card,
        input: { what: ask.what ?? "" },
        title: `Let Claude ${VERBS[action] ?? action} on ${site}?`,
        description: "In this session's preview.",
      };
  }
}

const failed = (text: string) => toResult({ error: text });

/** Does one step in the preview, and asks the user whatever the app says they have to allow first. */
export async function usePreview(
  action: PreviewAction,
  args: Record<string, unknown>,
  askApp: (granted: PreviewGrant[]) => Promise<PreviewReply>,
  askUser: AskUser,
  signal?: AbortSignal,
) {
  let granted: PreviewGrant[] = [];
  for (let asks = 0; asks < MOST_ASKS; asks++) {
    const reply = await askApp(granted);
    if (!reply.ask) return toResult(reply);
    const { ask } = reply;
    const answer = await askUser(previewCard(action, args, ask), signal);
    if (!answer) return failed("The session stopped before the user answered.");
    if (answer.decision === "deny") return failed(denialMessage(toolName(action), answer.reason));
    // The app keeps a website's yes itself, so that one is told only once.
    granted = granted.filter(({ kind }) => kind !== "site");
    granted.push(ask.kind === "site" ? { ...ask, project: answer.always === true } : ask);
  }
  return failed("The page keeps changing. Look at it again before you go on.");
}

const PLACE = z.object(TARGET);

/**
 * Tools for the session's preview pane. The app does the work, and decides what the user has to allow:
 * nothing on the session's own dev server, and each website by its address.
 */
export function previewTools(
  sessionId: string,
  emit: (request: PreviewRequest) => void,
  askUser: AskUser,
  mode: () => PermissionMode,
) {
  const run = (action: PreviewAction) => (args: Record<string, unknown>, extra: unknown) =>
    usePreview(
      action,
      args,
      (granted) => askPreview(emit, sessionId, { action, args, mode: mode(), granted }),
      askUser,
      (extra as { signal?: AbortSignal } | undefined)?.signal,
    );
  const acts = { annotations: { openWorldHint: true } };
  const looks = { annotations: { openWorldHint: true, readOnlyHint: true } };
  return [
    tool(
      "preview_open",
      "Open the session's dev server in Tenhand's preview, or a page on it. Pass a path like /settings or a full address; with nothing, it opens the dev server's home. Waits for the page to load. Local pages are open to you. For any other website the user is asked first, once for each address, and you act there with their sign-in. This also works while the user looks at another session.",
      { url: z.string().optional().describe("A path on the page that is open, or an http or https address.") },
      run("open"),
      acts,
    ),
    tool("preview_screenshot", "Take a screenshot of what the preview shows right now.", {}, run("screenshot"), looks),
    tool(
      "preview_zoom",
      "Take a larger picture of a part of the preview, to see small text or details: an element found by selector or text, or a rectangle.",
      {
        ...TARGET,
        x: z.number().optional().describe("Left edge of a rectangle, in the page's pixels from the left of the view."),
        y: z.number().optional().describe("Top edge, from the top of the view."),
        width: z.number().positive().optional(),
        height: z.number().positive().optional(),
      },
      run("zoom"),
      looks,
    ),
    tool(
      "preview_read",
      "Read the page in the preview: its address, title, visible text, and the buttons, links and fields you can use, with a selector for each. What is in a password field is left out.",
      {},
      run("read"),
      looks,
    ),
    tool(
      "preview_wait",
      "Wait until the preview shows some text or an element, or until it is gone.",
      {
        selector: z.string().optional().describe("A CSS selector for the element."),
        text: z.string().optional().describe("Text anywhere on the page."),
        gone: z.boolean().optional().describe("Wait until it is no longer there."),
        seconds: z.number().min(1).max(LONGEST_WAIT).optional().describe("How long at most; 10 if left out."),
      },
      run("wait"),
      looks,
    ),
    tool(
      "preview_problems",
      "Read what went wrong on the page in the preview: errors, warnings and failed requests, and the latest requests with their method, status and path.",
      {},
      run("problems"),
      looks,
    ),
    tool(
      "preview_size",
      "Change the size of the page in the preview, to see it as on a phone, a tablet or a laptop. responsive fits the pane again.",
      {
        size: z.enum(["responsive", "phone", "tablet", "laptop"]),
        rotated: z.boolean().optional().describe("Turned on its side. Not for responsive."),
      },
      run("size"),
      acts,
    ),
    tool(
      "preview_click",
      "Click an element in the preview, found by a CSS selector or by its visible text. The user sees a ring where you click.",
      {
        ...TARGET,
        count: z.number().int().min(1).max(3).optional().describe("2 for a double-click, 3 for a triple-click."),
      },
      run("click"),
      acts,
    ),
    tool(
      "preview_type",
      "Type text into the preview: into the element found by selector or text, or else into whatever has focus. Set submit to press Enter afterwards. On a website you can't type into a password or code field: ask the user to sign in there themselves.",
      {
        ...TARGET,
        value: z.string().describe("The text to type."),
        submit: z.boolean().optional().describe("Press Enter after typing."),
      },
      run("type"),
      acts,
    ),
    tool(
      "preview_press",
      "Press a key in the preview, such as Enter, Tab or Escape.",
      { key: z.enum(KEYS) },
      run("press"),
      acts,
    ),
    tool(
      "preview_scroll",
      "Scroll the preview: to an element found by selector or text, or by an amount. With both, it scrolls inside that element.",
      {
        ...TARGET,
        down: z.number().optional().describe("Pixels to scroll down; below zero scrolls up."),
        right: z.number().optional().describe("Pixels to scroll right; below zero scrolls left."),
      },
      run("scroll"),
      acts,
    ),
    tool(
      "preview_drag",
      "Drag one element in the preview onto another.",
      { from: PLACE.describe("What to drag."), to: PLACE.describe("Where to drop it.") },
      run("drag"),
      acts,
    ),
    tool(
      "preview_eval",
      "Run a JavaScript expression in the preview's page and get its value back as JSON. Promises are awaited. Use it to inspect state, not to fake user input. On a website the user is shown the whole script and asked every time.",
      { expression: z.string() },
      run("eval"),
      acts,
    ),
  ];
}
