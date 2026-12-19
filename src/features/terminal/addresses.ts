import { openUrl } from "@tauri-apps/plugin-opener";
import type { IBufferLine, IDecoration, IDisposable, IMarker, Terminal } from "@xterm/xterm";
import { findLinks, localPort, serverOf } from "./links";

export interface AddressOptions {
  /** The port Tenhand gave this worktree, if any. */
  port: number | null;
  open(url: string): void;
  found(url: string): void;
}

const GLOBE =
  '<svg width="11" height="11" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.75"/><path d="M2.5 8h11M8 2.25c1.7 1.7 2.4 3.6 2.4 5.75S9.7 12.05 8 13.75C6.3 12.05 5.6 10.15 5.6 8S6.3 3.95 8 2.25z"/></svg>';

const report = (error: unknown) => console.error("[terminal] could not open the browser", error);

function chip(url: string, options: AddressOptions) {
  const port = localPort(url);
  const other = options.port !== null && port !== options.port;
  const button = document.createElement("button");
  button.type = "button";
  button.className = other ? "terminal-address other" : "terminal-address";
  button.title = url;
  if (!other) button.innerHTML = GLOBE;
  button.append(other ? `Open preview · not ${options.port}` : "Open preview");
  // xterm starts a selection on mousedown anywhere over the screen.
  button.addEventListener("mousedown", (e) => e.stopPropagation());
  button.addEventListener("click", (e) => {
    e.stopPropagation();
    options.open(url);
  });
  return button;
}

/**
 * Underlines every web address (Ctrl+click opens the browser) and puts an Open preview chip after
 * each local address, once per server while its line is still in the buffer.
 */
export function watchAddresses(term: Terminal, options: AddressOptions): IDisposable {
  const chips = new Map<string, IDecoration>();
  let next: IMarker | undefined;

  const links = term.registerLinkProvider({
    provideLinks(y, callback) {
      const text = term.buffer.active.getLine(y - 1)?.translateToString(true) ?? "";
      const found = findLinks(text).map((link) => ({
        range: { start: { x: link.start + 1, y }, end: { x: link.end, y } },
        text: link.url,
        decorations: { underline: true, pointerCursor: true },
        activate(event: MouseEvent, url: string) {
          if (event.ctrlKey) void openUrl(url).catch(report);
        },
      }));
      callback(found.length ? found : undefined);
    },
  });

  const place = (row: number, cursor: number, col: number, url: string) => {
    const marker = term.registerMarker(row - cursor);
    if (!marker) return;
    const decoration = term.registerDecoration({ marker, x: Math.min(col, term.cols - 1), width: 1, layer: "top" });
    if (!decoration) {
      marker.dispose();
      return;
    }
    decoration.onRender((element) => {
      if (!element.firstChild) element.append(chip(url, options));
    });
    chips.set(serverOf(url), decoration);
  };

  const scan = () => {
    const buffer = term.buffer.active;
    if (buffer.type !== "normal") return;
    const cursor = buffer.baseY + buffer.cursorY;
    let row = next && !next.isDisposed ? next.line : 0;
    // Only finished lines: the one under the cursor may still be growing.
    while (row < cursor) {
      let end = row + 1;
      while (end < cursor && buffer.getLine(end)?.isWrapped) end++;
      if (end === cursor && buffer.getLine(cursor)?.isWrapped) break;
      const lines = Array.from({ length: end - row }, (_, i) => buffer.getLine(row + i)).filter(
        (line): line is IBufferLine => Boolean(line),
      );
      const text = lines.map((line, i) => line.translateToString(i === lines.length - 1)).join("");
      for (const link of findLinks(text)) {
        if (localPort(link.url) === null) continue;
        const server = serverOf(link.url);
        if (chips.get(server)?.isDisposed === false) continue;
        const last = link.end - 1;
        place(row + Math.floor(last / term.cols), cursor, (last % term.cols) + 1, link.url);
        options.found(link.url);
      }
      row = end;
    }
    next?.dispose();
    next = term.registerMarker(row - cursor);
  };

  const parsed = term.onWriteParsed(scan);
  return {
    dispose() {
      parsed.dispose();
      links.dispose();
      next?.dispose();
      for (const decoration of chips.values()) decoration.dispose();
    },
  };
}
