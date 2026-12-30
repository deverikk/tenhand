(() => {
  const waiting = new Map();
  const listeners = new Map();
  const commands = new Map();
  const queue = [];
  let port = null;
  let last = 0;
  let hello = null;
  let ready;
  const started = new Promise((resolve) => (ready = resolve));

  const post = (message) => (port ? port.postMessage(message) : queue.push(message));

  const call = (name, ...args) =>
    new Promise((resolve, reject) => {
      const id = ++last;
      waiting.set(id, { resolve, reject });
      try {
        post({ id, call: name, args });
      } catch (error) {
        waiting.delete(id);
        reject(error);
      }
    });

  const textOf = (value) => {
    if (typeof value === "string") return value;
    if (value instanceof Error) return value.stack || `${value.name}: ${value.message}`;
    try {
      return JSON.stringify(value) ?? String(value);
    } catch {
      return String(value);
    }
  };
  const report = (level, parts) => post({ log: level, text: parts.map(textOf).join(" ").slice(0, 10_000) });
  const failed = (text) => post({ log: "error", text: String(text).slice(0, 10_000), uncaught: true });

  for (const [method, level] of [
    ["log", "log"],
    ["info", "log"],
    ["warn", "log"],
    ["error", "error"],
  ]) {
    const original = console[method].bind(console);
    console[method] = (...parts) => {
      original(...parts);
      report(level, parts);
    };
  }
  const place = (file, line) => {
    const name = decodeURIComponent(String(file || "").replace(/^[a-z]+:\/\/[^/]+\/[^/]+\//, ""));
    return name && line ? `${name}:${line} ` : "";
  };
  addEventListener(
    "error",
    (event) => {
      if (event instanceof ErrorEvent)
        failed(`${place(event.filename, event.lineno)}${String(event.message).replace(/^Uncaught /, "")}`);
      else if (event.target?.src || event.target?.href) {
        failed(`Couldn't load ${place(event.target.src || event.target.href, 1).replace(/:1 $/, "")}`);
      }
    },
    true,
  );
  addEventListener("tenhand-started", () => post({ started: true }));
  addEventListener("unhandledrejection", (event) => failed(textOf(event.reason)));

  const theme = ({ variables, dark }) => {
    for (const [name, value] of Object.entries(variables)) document.documentElement.style.setProperty(name, value);
    document.documentElement.style.colorScheme = dark ? "dark" : "light";
    document.documentElement.dataset.theme = dark ? "dark" : "light";
  };

  const tell = async (name, payload) => {
    for (const listener of [...(listeners.get(name) ?? [])]) {
      try {
        await listener(payload);
      } catch (error) {
        failed(textOf(error));
      }
    }
  };

  const onMessage = async ({ data }) => {
    if (data.id) {
      const asked = waiting.get(data.id);
      waiting.delete(data.id);
      if (!asked) return;
      if (data.error) asked.reject(Object.assign(new Error(data.error), { code: data.code }));
      else asked.resolve(data.result);
    } else if (data.command) {
      const run = commands.get(data.command);
      if (!run) return failed(`Nothing runs the command "${data.command}". Add it with tenhand.commands.on().`);
      try {
        await run(data.args);
      } catch (error) {
        failed(textOf(error));
      }
    } else if (data.event === "theme") {
      theme(data.payload);
      void tell("theme", data.payload);
    } else if (data.event) void tell(data.event, data.payload);
  };

  addEventListener("message", (event) => {
    if (port || event.source !== parent || !event.data?.tenhand) return;
    hello = event.data.tenhand;
    theme(hello.theme);
    port = event.ports[0];
    port.onmessage = onMessage;
    for (const message of queue.splice(0)) port.postMessage(message);
    ready(hello);
  });
  parent.postMessage({ tenhand: "hello" }, "*");

  const on = (name, listener) => {
    if (!listeners.has(name)) listeners.set(name, new Set());
    listeners.get(name).add(listener);
    return () => listeners.get(name).delete(listener);
  };

  const encode = (bytes) => {
    let text = "";
    for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
    return btoa(text);
  };
  const decode = (text) => Uint8Array.from(atob(text), (letter) => letter.charCodeAt(0));

  const request = async (url, { method, headers, body, auth } = {}) => {
    const ask = { url: String(url), method, headers: headers && Object.fromEntries(new Headers(headers)), auth };
    if (body instanceof ArrayBuffer) body = new Uint8Array(body);
    if (body instanceof Uint8Array) Object.assign(ask, { body: encode(body), binary: true });
    else if (typeof body === "string") ask.body = body;
    else if (body !== undefined && body !== null) {
      ask.body = JSON.stringify(body);
      ask.headers = { "content-type": "application/json", ...ask.headers };
    }
    const reply = await call("fetch", ask);
    const text = () => (reply.binary ? new TextDecoder().decode(decode(reply.body)) : reply.body);
    return {
      status: reply.status,
      ok: reply.status >= 200 && reply.status < 300,
      headers: new Headers(reply.headers),
      text: async () => text(),
      json: async () => JSON.parse(text()),
      bytes: async () => (reply.binary ? decode(reply.body) : new TextEncoder().encode(reply.body)),
    };
  };

  const group = (name, methods) =>
    Object.fromEntries(methods.map((method) => [method, (...args) => call(`${name}.${method}`, ...args)]));

  const api = {
    /** Resolves once Tenhand answers, with what this frame is. */
    ready: started.then(({ id, version, pane, data }) => ({ id, version, pane, data })),
    on,
    send: (message) => call("send", message),
    fetch: request,
    toast: (toast) => call("toast", typeof toast === "string" ? { title: toast } : toast),
    commands: {
      on(id, run) {
        commands.set(id, run);
        return () => commands.get(id) === run && commands.delete(id);
      },
      ...group("commands", ["run"]),
    },
    panes: group("panes", ["open", "close"]),
    sidebar: group("sidebar", ["set", "resize"]),
    messageBox: group("messageBox", ["text", "mark", "insert", "replace", "show", "shake"]),
    badge: group("badge", ["set"]),
    status: group("status", ["set"]),
    dialogs: group("dialogs", ["show"]),
    settings: group("settings", ["all"]),
    storage: group("storage", ["get", "set", "remove", "keys"]),
    permissions: group("permissions", ["has", "request"]),
    project: group("project", ["current"]),
    sessions: group("sessions", ["list", "current", "messages", "open", "draft", "start"]),
    board: group("board", ["list", "add"]),
    files: group("files", ["list", "read"]),
    links: group("links", ["open"]),
  };
  Object.defineProperty(window, "tenhand", { value: Object.freeze(api) });
})();
