import { Channel, invoke } from "@tauri-apps/api/core";
import { createEffect, createMemo, createRoot, createSignal, on } from "solid-js";
import { events } from "../../core";
import { configProject } from "./configProject";
import {
  connectorGroups,
  connectorList,
  type Config,
  type Connector,
  type ConnectorAsk,
  type ConnectorScope,
  type ConnectorState,
  type FoundConnector,
  type Rule,
} from "./connectors";
import { sameData } from "./pageHelpers";

function askClaude(folder: string, ask: ConnectorAsk): Promise<ConnectorState[]> {
  const requestId = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const sub = events.on("sidecar.event", ({ payload: event }) => {
      if (event.type === "connectors.answered" && event.payload.requestId === requestId) {
        sub.dispose();
        if (event.payload.connectors) resolve(event.payload.connectors);
        else reject(new Error(event.payload.error ?? "Claude Code didn't answer."));
      } else if (event.type === "sidecar.exited") {
        sub.dispose();
        reject(new Error("The connection to Claude Code was lost."));
      }
    });
    invoke("ask_connectors", { requestId, folder: folder || null, ask }).catch((error) => {
      sub.dispose();
      reject(error);
    });
  });
}

export interface Saving {
  name: string;
  scope: ConnectorScope;
  config: Config;
  before?: FoundConnector;
}

export const connectorStore = createRoot(() => {
  const [onDisk, setOnDisk] = createSignal<FoundConnector[] | null>(null, sameData);
  const [rules, setRules] = createSignal<Record<string, Rule>>({});
  const [states, setStates] = createSignal<ConnectorState[] | null>(null);
  const [looking, setLooking] = createSignal<string[]>([]);
  const [signing, setSigning] = createSignal<{ id: string; name: string; link: string } | null>(null);
  const [selected, setSelected] = createSignal<string | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  const folder = configProject.folder;

  const refresh = async () => {
    const asked = folder();
    try {
      const found = await invoke<{ connectors: FoundConnector[]; rules: Record<string, Rule> }>("list_connectors", {
        folder: asked || null,
      });
      if (asked !== folder()) return;
      setOnDisk(found.connectors);
      setRules(found.rules);
      setError(null);
    } catch (reason) {
      if (asked === folder()) setError(String(reason));
    }
  };
  createEffect(
    on(folder, () => {
      setOnDisk(null);
      setStates(null);
      setLooking([]);
      void refresh();
    }),
  );

  const list = createMemo(() =>
    connectorList(onDisk() ?? [], states(), { signing: signing()?.name, looking: looking() }),
  );
  const groups = createMemo(() => connectorGroups(list()));
  const current = createMemo(
    () => list().find(({ name }) => name === selected()) ?? groups()[0]?.connectors[0] ?? null,
  );
  const others = (name: string) => list().flatMap((one) => (one.name === name ? [] : [one.name]));

  let reading: { folder: string; done: Promise<void> } | null = null;
  /** Starts every connector to see which work. It takes seconds, so once per project is enough. */
  const readAll = () => {
    const asked = folder();
    if (reading?.folder === asked) return reading.done;
    const done = askClaude(asked, { kind: "read", others: [] })
      .then(
        (found) => {
          if (asked !== folder()) return;
          setStates(found);
          setError(null);
        },
        (reason: unknown) => {
          if (asked === folder()) setError(reason instanceof Error ? reason.message : String(reason));
        },
      )
      .finally(() => (reading = null));
    reading = { folder: asked, done };
    return done;
  };

  /** Asks about one of them, with the others left alone. */
  const about = async (name: string, ask: ConnectorAsk) => {
    const asked = folder();
    setLooking((names) => [...names, name]);
    try {
      const found = await askClaude(asked, ask);
      if (asked !== folder()) return;
      setStates((all) => [
        ...(all ?? []).filter((one) => one.name !== name),
        ...found.filter((one) => one.name === name),
      ]);
    } finally {
      if (asked === folder()) setLooking((names) => names.filter((one) => one !== name));
    }
  };
  const test = (name: string) => about(name, { kind: "read", only: name, others: others(name) });

  /** Reads the files again, and starts those that weren't there before to see if they work. */
  const changedOnDisk = async () => {
    const [asked, before] = [folder(), onDisk()];
    await refresh();
    if (asked !== folder() || !before || !states()) return;
    const known = new Set([...before.map(({ name }) => name), ...states()!.map(({ name }) => name), ...looking()]);
    const added = (onDisk() ?? []).filter(({ name, waiting }) => !waiting && !known.has(name));
    await Promise.allSettled([...new Set(added.map(({ name }) => name))].map(test));
  };

  const allow = async (names: string[]) => {
    await invoke("use_connectors", { folder: folder(), names });
    await refresh();
    await Promise.all(names.map(test));
  };

  const signIn = async (name: string) => {
    const asked = folder();
    const id = crypto.randomUUID();
    const onLink = new Channel<string>();
    onLink.onmessage = (link) => setSigning((now) => (now?.id === id ? { ...now, link } : now));
    if (signing()) await invoke("cancel_sign_in", { id: signing()!.id });
    setSigning({ id, name, link: "" });
    try {
      await invoke("sign_in_connector", { id, folder: asked || null, name, onLink });
    } catch (reason) {
      if (reason !== "canceled") throw reason;
      return;
    } finally {
      setSigning((now) => (now?.id === id ? null : now));
    }
    if (asked === folder()) await test(name);
  };

  return {
    list,
    groups,
    current,
    rules,
    error,
    signing,
    loaded: () => onDisk() !== null,
    waiting: () => list().filter(({ phase }) => phase === "waiting"),
    needsYou: () => list().filter(({ phase }) => phase === "waiting" || phase === "signIn").length,
    taken: (scope: ConnectorScope) => (onDisk() ?? []).flatMap((one) => (one.scope === scope ? [one.name] : [])),
    select: setSelected,
    refresh,
    changedOnDisk,
    start: () => (states() ? Promise.resolve() : readAll()),
    readAll,
    test,
    allow,
    signIn,
    cancelSignIn: () => invoke("cancel_sign_in", { id: signing()?.id ?? "" }),
    async turn({ name, phase }: Connector, on: boolean) {
      if (phase === "skipped" && on) return allow([name]);
      await about(name, { kind: "turn", name, on, others: others(name) });
    },
    /** Starts it without keeping it anywhere. */
    tryOut: async (name: string, config: Config) =>
      (await askClaude(folder(), { kind: "test", name, config })).find((one) => one.name === name),
    async save({ name, scope, config, before }: Saving) {
      if (before?.name === name && before.scope === scope) {
        await invoke("edit_connector", { folder: folder() || null, name, scope, config });
      } else {
        const old = before && { name: before.name, scope: before.scope };
        await askClaude(folder(), { kind: "save", name, scope, config, before: old });
      }
      if (before && before.name !== name) setStates((all) => all && all.filter((one) => one.name !== before.name));
      setSelected(name);
      if (scope === "project") await invoke("use_connectors", { folder: folder(), names: [name] });
      await refresh();
      void test(name).catch((reason: unknown) => setError(String(reason)));
    },
    async remove({ name, scope }: FoundConnector) {
      await askClaude(folder(), { kind: "remove", name, scope });
      setStates((all) => all && all.filter((one) => one.name !== name));
      await refresh();
      if (list().some((one) => one.name === name)) await test(name);
    },
    async setRule(tools: string[], rule: Rule | "none") {
      await invoke("set_tool_rule", { folder: folder() || null, tools, rule: rule === "none" ? null : rule });
      await refresh();
    },
  };
});
