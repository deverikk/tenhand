import { themeNow, onTheme } from "./theme";

export interface Connected {
  pane: string | null;
  element: HTMLIFrameElement;
  started: boolean;
  tell(event: string, payload: unknown): void;
  run(command: string, args: unknown): void;
}

export interface BridgeOptions {
  id: string;
  version: string;
  pane: string | null;
  data(): unknown;
  call(name: string, args: unknown[], from: Connected): Promise<unknown>;
  log(level: "log" | "error", text: string): void;
  uncaught(text: string, from: Connected): void;
  started(from: Connected): void;
  connected(from: Connected): void;
}

/** Answers a sandboxed page, which can do nothing but send messages here. */
export function connect(element: HTMLIFrameElement, options: BridgeOptions) {
  let port: MessagePort | null = null;
  const page: Connected = {
    pane: options.pane,
    element,
    started: false,
    tell: (event, payload) => send({ event, payload }),
    run: (command, args) => send({ command, args }),
  };
  const send = (message: unknown) => {
    try {
      port?.postMessage(message);
    } catch (error) {
      options.log("error", String(error));
    }
  };

  const onMessage = async (from: MessagePort, data: Record<string, unknown> | null) => {
    if (!data || typeof data !== "object") return;
    if (typeof data.log === "string") {
      const text = String(data.text).slice(0, 10_000);
      options.log(data.log === "error" ? "error" : "log", text);
      if (data.uncaught) options.uncaught(text, page);
    } else if (data.started) {
      page.started = true;
      options.started(page);
    } else if (typeof data.call === "string" && typeof data.id === "number") {
      const { id, call } = data;
      const args = Array.isArray(data.args) ? data.args : [];
      let answer: Record<string, unknown>;
      try {
        answer = { id, result: await options.call(call, args, page) };
      } catch (error) {
        answer = {
          id,
          error: error instanceof Error ? error.message : String(error),
          code: error instanceof NotAllowed ? "notAllowed" : undefined,
        };
      }
      // The page may have been loaded again since.
      if (port === from) send(answer);
    }
  };

  const onHello = (event: MessageEvent) => {
    if (event.source !== element.contentWindow || event.data?.tenhand !== "hello") return;
    port?.close();
    const channel = new MessageChannel();
    const mine = channel.port1;
    port = mine;
    page.started = false;
    mine.onmessage = ({ data }) => void onMessage(mine, data);
    const { id, version, pane } = options;
    const hello = { id, version, pane, data: options.data() ?? null, theme: themeNow() };
    // A sandboxed page has no origin to name.
    element.contentWindow!.postMessage({ tenhand: hello }, "*", [channel.port2]);
    options.connected(page);
  };
  addEventListener("message", onHello);
  const stopTheme = onTheme((theme) => page.tell("theme", theme));

  return () => {
    removeEventListener("message", onHello);
    stopTheme();
    port?.close();
    port = null;
  };
}

export class NotAllowed extends Error {}
