import { invoke } from "@tauri-apps/api/core";

const MAX_CHARS = 4000;
const PER_MINUTE = 60;

const firstLine = (text: string) => text.trimStart().split("\n", 1)[0];

function frames(error: Error) {
  return (error.stack ?? "").split("\n").filter((line) => /^\s+at .+:\d+:\d+\)?$/.test(line));
}

// Objects can hold prompts and replies, so only errors and plain values are written out.
function describe(value: unknown): string {
  if (value instanceof Error) return `${value.name}: ${firstLine(value.message)}`;
  if (typeof value === "string") return firstLine(value);
  if (typeof value === "function") return "[function]";
  if (typeof value === "object" && value !== null) return `[${value.constructor?.name ?? "object"}]`;
  return String(value);
}

export function describeAll(values: unknown[]) {
  const stack = values.flatMap((value) => (value instanceof Error ? frames(value) : []));
  return [values.map(describe).join(" "), ...stack].join("\n").slice(0, MAX_CHARS);
}

/** Lets through only so many a minute, so an error in a loop can't flood the log. */
export function limiter(perMinute: number) {
  let started = -Infinity;
  let passed = 0;
  return (now: number) => {
    if (now - started >= 60_000) {
      started = now;
      passed = 0;
    }
    return ++passed <= perMinute;
  };
}

export function captureErrors() {
  const allowed = limiter(PER_MINUTE);
  const send = (...values: unknown[]) => {
    try {
      if (!allowed(performance.now())) return;
      // Reporting a failure here would only end up here again.
      invoke("log_interface_error", { message: describeAll(values) }).catch(() => {});
    } catch {}
  };

  const { error } = console;
  console.error = (...values: unknown[]) => {
    error.apply(console, values);
    send(...values);
  };
  addEventListener("error", (event) => send("[uncaught]", event.error ?? event.message));
  addEventListener("unhandledrejection", (event) => send("[unhandled rejection]", event.reason));
}
