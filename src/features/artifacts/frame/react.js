import * as React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import * as ReactDOM from "react-dom";
import * as ReactDOMClient from "react-dom/client";

const modules = {
  react: React,
  "react/jsx-runtime": jsxRuntime,
  "react-dom": ReactDOM,
  "react-dom/client": ReactDOMClient,
};
globalThis.artifactModules = modules;

const alone = window === window.parent;
let shown = null;
let running = null;

function say(kind, detail) {
  if (!alone) window.parent.postMessage({ artifact: kind, ...detail }, "*");
  else if (kind === "failed" && !shown) document.body.textContent = detail.message;
}

function lineOf(error, name) {
  const at = String(error?.stack ?? "").split(`${encodeURIComponent(name)}:`)[1];
  return at ? parseInt(at, 10) || null : null;
}

function fail(attempt, error, line) {
  // Adding a script that doesn't parse puts words of its own in front.
  const message = (error?.message ?? String(error)).replace(/^Failed to execute 'append' on 'Element': /, "");
  if (running === attempt && attempt !== shown) {
    running = null;
    attempt.host.remove();
    // Unmounting while React is still rendering isn't allowed.
    setTimeout(() => attempt.root?.unmount());
  }
  say("failed", {
    id: attempt.id,
    message,
    line: line === undefined ? lineOf(error, attempt.name) : line,
    missing: error?.missing ?? null,
    showing: Boolean(shown) && shown !== attempt,
  });
}

function show(attempt) {
  if (running !== attempt || attempt === shown) return;
  const old = shown;
  shown = attempt;
  attempt.host.style.display = "";
  if (old) {
    old.host.remove();
    setTimeout(() => old.root?.unmount());
  }
  say("shown", { id: attempt.id });
}

class Boundary extends React.Component {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error) {
    fail(this.props.attempt, error);
  }
  componentDidMount() {
    if (!this.state.failed) show(this.props.attempt);
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

function componentIn(exports) {
  if (exports.default) return exports.default;
  const found = Object.entries(exports).filter(([name, value]) => /^[A-Z]/.test(name) && typeof value === "function");
  return found.length === 1 ? found[0][1] : null;
}

globalThis.showArtifact = (id, name, run) => {
  running?.host !== shown?.host && running?.host.remove();
  const host = document.createElement("div");
  host.id = "root";
  host.style.display = "none";
  const attempt = (running = { id, name, host, root: null });
  document.body.prepend(host);
  let mountsItself = false;
  const require = (wanted) => {
    if (wanted === "react-dom/client") mountsItself = true;
    if (Object.hasOwn(modules, wanted)) return modules[wanted];
    throw Object.assign(new Error(`“${wanted}” isn't built in`), { missing: wanted });
  };
  try {
    const module = { exports: {} };
    run(require, module, module.exports);
    const Component = componentIn(module.exports);
    if (!Component && mountsItself) return show(attempt);
    if (!Component) throw new Error("It has no default export to show");
    attempt.root = ReactDOMClient.createRoot(host, { onCaughtError() {} });
    attempt.root.render(
      React.createElement(
        Boundary,
        { attempt },
        React.isValidElement(Component) ? Component : React.createElement(Component),
      ),
    );
  } catch (error) {
    fail(attempt, error);
  }
};

/** Called before a script that may not even parse, so its error has a run to belong to. */
let expected = null;
globalThis.expectArtifact = (id, name) => (expected = { id, name });

addEventListener("error", (event) => {
  if (!event.message || event.message.startsWith("ResizeObserver loop")) return;
  const attempt =
    running && running.id === expected?.id ? running : { ...expected, host: document.createElement("div") };
  const error = event.error ?? event.message;
  const own = event.filename.endsWith(encodeURIComponent(attempt.name)) ? event.lineno : null;
  fail(attempt, error, lineOf(error, attempt.name) ?? own);
});
addEventListener("unhandledrejection", (event) => running && fail(running, event.reason));
