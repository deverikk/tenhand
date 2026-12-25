import { openUrl } from "@tauri-apps/plugin-opener";
import { createEffect, createMemo, createSignal, on, onCleanup } from "solid-js";
import { activePage, executeCommand } from "../../core";
import { problemsOf, type Problem } from "./details";
import type { SessionContext } from "./sessionContext";

export type ConnectorProblem = Exclude<Problem, { kind: "long" }>;

const WORKED_KEY = "tenhand.connectors.worked";

const [worked, setWorked] = createSignal<ReadonlySet<string>>(
  (() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(WORKED_KEY) ?? "[]");
      return new Set(Array.isArray(saved) ? saved.filter((name) => typeof name === "string") : []);
    } catch {
      return new Set<string>();
    }
  })(),
);

/** The connectors that were connected before, so one that isn't now has stopped working. */
export { worked };

function rememberWorking(names: string[]) {
  if (names.every((name) => worked().has(name))) return;
  setWorked((known) => new Set([...known, ...names]));
  localStorage.setItem(WORKED_KEY, JSON.stringify([...worked()]));
}

export type ConnectorTrouble = ReturnType<typeof createConnectorTrouble>;

/** What Claude has to do without in a session, and what helps. */
export function createConnectorTrouble(context: SessionContext) {
  const [dismissed, setDismissed] = createSignal<readonly string[]>([]);
  const [trying, setTrying] = createSignal<string | null>(null);
  const [away, setAway] = createSignal<string | null>(null);

  createEffect(() =>
    rememberWorking(
      context
        .servers()
        .filter(({ status }) => status === "connected")
        .map(({ name }) => name),
    ),
  );

  const all = createMemo(() =>
    problemsOf({ memory: [], servers: context.servers() }, context.off(), worked()).filter(
      (problem): problem is ConnectorProblem => problem.kind !== "long",
    ),
  );
  // One that works again and then stops is news.
  createEffect(() => {
    const names = all().map(({ name }) => name);
    setDismissed((kept) => (kept.every((name) => names.includes(name)) ? kept : kept.filter((n) => names.includes(n))));
  });

  const reconnect = async (name: string) => {
    if (context.busy()) return;
    setTrying(name);
    await context.read(name);
  };
  createEffect(on(context.busy, (busy) => !busy && setTrying(null), { defer: true }));

  // Signing in happens somewhere else, so it is only known to be done when the reader is back.
  const comeBack = () => {
    const name = away();
    if (!name || activePage.get()) return;
    setAway(null);
    void reconnect(name);
  };
  addEventListener("focus", comeBack);
  onCleanup(() => removeEventListener("focus", comeBack));
  createEffect(on(activePage.get, comeBack, { defer: true }));

  return {
    all,
    shown: () => all().filter(({ name }) => !dismissed().includes(name)),
    trying,
    reconnect,
    dismiss: () => setDismissed(all().map(({ name }) => name)),
    async signIn(problem: ConnectorProblem & { kind: "signIn" }) {
      if (problem.account) await openUrl("https://claude.ai/settings/connectors");
      else await executeCommand("config.connectors");
      setAway(problem.name);
    },
  };
}
