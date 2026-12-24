/** When a page that doesn't update by itself is loaded again. */
export const RELOADS = ["off", "reply", "edit"] as const;
export type Reload = (typeof RELOADS)[number];

export const RELOAD_LABELS: Record<Reload, string> = {
  off: "Off, I'll reload",
  reply: "When Claude is done",
  edit: "After every edit",
};

export function parsePreviewSettings(raw: string | null): { reload: Reload } {
  try {
    const { reload } = JSON.parse(raw ?? "null") ?? {};
    if (RELOADS.includes(reload)) return { reload };
  } catch {
    // A damaged value counts as none.
  }
  return { reload: "off" };
}

export interface PageNow {
  /** The dev server updates it, or loads it again, by itself. */
  live: boolean;
  /** The user is writing in a field, which a reload would empty. */
  typing: boolean;
  x: number;
  y: number;
}

export const PAGE_NOW = `(() => {
  const scripts = ["/@vite/client", "webpack-dev-server", "browser-sync", "livereload"];
  const live = scripts.some((part) => document.querySelector('script[src*="' + part + '"]')) ||
    ["$RefreshReg$", "___browserSync___", "LiveReload"].some((name) => name in window) ||
    Object.keys(window).some((name) => /^(webpackHotUpdate|parcelHotUpdate)/.test(name));
  let field = document.activeElement;
  while (field?.shadowRoot?.activeElement) field = field.shadowRoot.activeElement;
  const typing = document.hasFocus() && !!field &&
    (field.isContentEditable || field.matches("textarea, select, input:not([type=button], [type=submit], [type=reset], [type=checkbox], [type=radio])"));
  return { live, typing, x: scrollX, y: scrollY };
})()`;

/** Goes back to where the page was, also when its content comes a moment later. The user's own scrolling ends it. */
export const scrollBack = (x: number, y: number) => `(async () => {
  let own = false;
  const taken = () => (own = true);
  const kinds = ["wheel", "pointerdown", "keydown"];
  for (const kind of kinds) addEventListener(kind, taken, { capture: true, passive: true });
  for (let left = 15; left && !own && Math.abs(scrollY - ${y}) > 1; left--) {
    scrollTo({ left: ${x}, top: ${y}, behavior: "instant" });
    await new Promise((done) => setTimeout(done, 100));
  }
  for (const kind of kinds) removeEventListener(kind, taken, true);
})()`;

const SETTLE_MS = 400;
const AGAIN_MS = 1000;

/** Loads a page again after an edit, once nothing stands in the way. */
export function createReloader(page: {
  /** Out of sight or in use, so it has to wait; `gone` when there is nothing to load again. */
  state(): "ready" | "wait" | "gone";
  look(): Promise<PageNow>;
  reload(now: PageNow): void;
}) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let asked = 0;

  const later = (ms: number) => {
    clearTimeout(timer);
    timer = setTimeout(() => void attempt(), ms);
  };
  const attempt = async () => {
    const state = page.state();
    if (state === "gone") return;
    if (state === "wait") return later(AGAIN_MS);
    const mine = asked;
    const now = await page.look().catch(() => null);
    // Asked again meanwhile, which has a timer of its own.
    if (mine !== asked || !now || now.live) return;
    if (now.typing || page.state() === "wait") return later(AGAIN_MS);
    page.reload(now);
  };

  return {
    ask() {
      asked++;
      later(SETTLE_MS);
    },
    stop() {
      asked++;
      clearTimeout(timer);
    },
  };
}

interface Part {
  type: string;
  id?: string;
  name?: string;
  tool_use_id?: string;
  is_error?: boolean;
}

/** Follows a session's messages for edits that went through. */
export function createEditWatch(editTools: ReadonlySet<string>, onEdit: () => void, onDone: () => void) {
  const running = new Set<string>();
  let edited = false;
  const done = () => {
    if (edited) onDone();
    edited = false;
  };
  return {
    message(message: { type: string; message?: unknown }) {
      if (message.type === "result") return done();
      const { content } = (message.message ?? {}) as { content?: unknown };
      if (!Array.isArray(content)) return;
      for (const part of content as Part[]) {
        if (part.type === "tool_use" && part.id && editTools.has(part.name ?? "")) running.add(part.id);
        if (part.type !== "tool_result" || !running.delete(part.tool_use_id ?? "") || part.is_error) continue;
        edited = true;
        onEdit();
      }
    },
    ended() {
      running.clear();
      done();
    },
  };
}
