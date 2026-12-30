import { Channel, convertFileSrc, invoke } from "@tauri-apps/api/core";
import { batch, createRoot, createSignal } from "solid-js";
import {
  activateFeature,
  activePage,
  executeCommand,
  keybindingOwner,
  workspace,
  type Disposable,
  type FeatureContext,
} from "../../core";
import { messageBox } from "../session";
import { connect, type Connected } from "./bridge";
import { answerCall, type Row, type Running, type Status } from "./calls";
import { closeDialogOf } from "./dialogs";
import { nameOf, paneType, type Pane, type Ready } from "./extensions";
import { extensionStore as store } from "./extensionStore";
import { extensionIcon } from "./icons";
import { ExtensionPane, SidebarPage } from "./ExtensionPane";
import { SidebarSection, StatusItem } from "./slots";

/** How long after a choice an extension may still open something. */
const IN_USE_MS = 60_000;

export interface Instance extends Running {
  key: number;
  base: string;
  startedAt: number;
  rows(section: string): Row[];
  height(section: string): number;
  badge(): boolean;
  drawing(): boolean;
  status(): Status | null;
  dataFor(pane: string): unknown;
  attach(element: HTMLIFrameElement, pane: string | null): () => void;
  touch(): void;
}

interface Kept {
  instance: Instance;
  registered: Disposable;
  from: string;
}

const [instances, setInstances] = createRoot(() => createSignal<Record<string, Kept>>({}));
const watched = new Set<string>();
// Starting takes a moment, and only the last of several starts counts.
const turns = new Map<string, number>();
let keys = 0;

export const instanceOf = (id: string): Instance | undefined => instances()[id]?.instance;
export const allInstances = () => Object.values(instances()).map(({ instance }) => instance);

const originOf = (extension: Ready) => JSON.stringify([extension.folder, extension.manifest]);

function createInstance(extension: Ready, base: string): Instance {
  const { id, manifest } = extension;
  const pages = new Set<Connected>();
  const [rows, setRows] = createSignal<Record<string, Row[]>>({});
  const [heights, setHeights] = createSignal<Record<string, number>>({});
  const [badge, setBadge] = createSignal(false);
  const [drawing, setDrawing] = createSignal(false);
  const [status, setStatus] = createSignal<Status | null>(null);
  const data = new Map<string, unknown>();
  let waiting: [string, unknown][] = [];
  let touched = 0;
  const startedAt = Date.now();
  const main = () => [...pages].find((page) => page.pane === null);

  const instance: Instance = {
    key: ++keys,
    extension,
    base,
    startedAt,
    rows: (section) => rows()[section] ?? [],
    setRows: (section, next) => void setRows((now) => ({ ...now, [section]: next })),
    height: (section) => heights()[section] ?? 0,
    setHeight: (section, height) => void setHeights((now) => ({ ...now, [section]: height })),
    drawing,
    draw: (on) => void setDrawing(on),
    badge,
    setBadge: (on) => void setBadge(on),
    status,
    setStatus: (next) => void setStatus(next),
    touch: () => void (touched = Date.now()),
    inUse: () => Date.now() - touched < IN_USE_MS || [...pages].some((page) => page.element === document.activeElement),
    dataFor: (pane) => data.get(pane),
    tell(event, payload, except) {
      for (const page of pages) if (page !== except) page.tell(event, payload);
    },
    run(command, args) {
      const page = main();
      if (store.failure(id)) showExtension(id);
      else if (page?.started) page.run(command, args ?? null);
      else waiting.push([command, args]);
    },
    choose(command, args) {
      instance.touch();
      instance.run(command, args);
    },
    openPane(pane, given) {
      const type = paneType(id, pane);
      const isOpen = workspace.isOpen(type);
      data.set(pane, given);
      activePage.showWorkspace();
      workspace.open(type);
      if (isOpen && given !== undefined) {
        for (const page of pages) if (page.pane === pane) page.tell("open", given);
      }
    },
    attach(element, pane) {
      let page: Connected | null = null;
      const stop = connect(element, {
        id,
        version: manifest.version,
        pane,
        data: () => (pane === null ? null : data.get(pane)),
        call: (name, args, from) => answerCall(instance, name, args, from),
        log: (level, text) => store.log(id, level, text),
        uncaught(text, from) {
          if (from.pane === null && !from.started) store.setFailure(id, text);
        },
        started() {
          if (store.failure(id)) return;
          store.log(id, "tenhand", `Started in ${Date.now() - startedAt} ms`);
          for (const [command, args] of waiting.splice(0)) main()?.run(command, args ?? null);
        },
        connected(next) {
          page = next;
          pages.add(next);
        },
      });
      return () => {
        stop();
        if (page) pages.delete(page);
        waiting = pane === null ? [] : waiting;
      };
    },
  };
  return instance;
}

function register(ctx: FeatureContext, instance: Instance) {
  const { extension } = instance;
  const { id, manifest } = extension;
  const { adds } = manifest;
  const name = nameOf(extension);
  const { choose } = instance;
  const icon = extensionIcon(instance);

  for (const pane of adds.panes) {
    ctx.registerPane({
      id: paneType(id, pane.id),
      title: pane.title,
      icon,
      component: () => ExtensionPane({ id, pane: pane.id }),
      place: pane.place,
      staysLoaded: true,
    });
    ctx.registerCommand({
      id: `extension.${id}.open.${pane.id}`,
      title: `Show ${pane.title}`,
      category: name,
      palette: true,
      icon,
      run: () => openPane(id, pane),
    });
  }
  for (const command of adds.commands) {
    const owner = command.shortcut && keybindingOwner(command.shortcut, `extension.${id}.${command.id}`);
    if (owner) {
      store.log(
        id,
        "error",
        `${command.shortcut} is taken by "${owner.title}", so "${command.title}" has no shortcut.`,
      );
    }
    ctx.registerCommand({
      id: `extension.${id}.${command.id}`,
      title: command.title,
      description: command.description ?? undefined,
      category: name,
      palette: command.palette,
      icon,
      keybinding: owner ? undefined : (command.shortcut ?? undefined),
      run: (args?: unknown) => choose(command.id, args),
    });
  }
  const titleOf = (command: string) => adds.commands.find((one) => one.id === command)?.title ?? command;
  for (const menu of ["session", "chat", "card"] as const) {
    for (const [index, item] of adds.menus[menu].entries()) {
      ctx.registerMenuItem({
        id: `extension.${id}.${menu}.${index}`,
        menu,
        label: item.title ?? titleOf(item.command),
        note: name,
        run: (target) => choose(item.command, target),
      });
    }
  }
  const bar = adds.activityBar;
  if (bar) {
    const pane = adds.panes.find((one) => one.id === bar.pane);
    ctx.registerActivityBarItem({
      id: `extension.${id}`,
      title: bar.title,
      icon,
      order: 100,
      hint: () => (bar.title === name ? "extension" : name),
      badge: () => (instance.badge() ? "has news" : null),
      active: () => !!pane && !activePage.get() && workspace.isOnScreen(paneType(id, pane.id)),
      run: () => {
        if (!pane) return choose(bar.command!);
        if (!activePage.get() && workspace.isOnScreen(paneType(id, pane.id))) workspace.close(paneType(id, pane.id));
        else openPane(id, pane);
      },
    });
  }
  for (const section of adds.sidebar) {
    const { page } = section;
    if (page) {
      ctx.registerSidebarSection({
        id: `extension.${id}.${section.id}`,
        title: section.title,
        component: () => SidebarPage({ instance, id: section.id, page, title: section.title }),
      });
      continue;
    }
    ctx.registerSidebarSection({
      id: `extension.${id}.${section.id}`,
      title: section.title,
      component: () =>
        SidebarSection({
          title: section.title,
          from: name,
          rows: () => instance.rows(section.id),
          onChoose: section.command ? (row) => choose(section.command!, row.args ?? row.id) : undefined,
        }),
    });
  }
  ctx.registerTitleBarItem({
    id: `extension.${id}`,
    component: () => StatusItem({ from: name, status: instance.status, onChoose: choose }),
  });
}

export function openPane(id: string, pane: Pick<Pane, "id">) {
  instanceOf(id)?.touch();
  activePage.showWorkspace();
  workspace.open(paneType(id, pane.id));
}

export function showExtension(id: string) {
  store.select(id);
  void executeCommand("extensions.open");
}

async function start(extension: Ready) {
  const { id } = extension;
  const turn = (turns.get(id) ?? 0) + 1;
  turns.set(id, turn);
  let token: string;
  try {
    token = await invoke<string>("stage_extension", { id });
  } catch (reason) {
    if (turns.get(id) === turn) store.setFailure(id, String(reason));
    return;
  }
  if (turns.get(id) !== turn) return;
  store.setFailure(id, "");
  const instance = createInstance(extension, `${convertFileSrc("", "extension")}${token}/`);
  const before = instances()[id];
  // Together, so that open panes stay where they are while it starts again.
  batch(() => {
    before?.registered.dispose();
    messageBox.unmark(id);
    closeDialogOf(id);
    store.forgetRequests(id);
    const registered = activateFeature({ id: `extension.${id}`, activate: (ctx) => register(ctx, instance) });
    setInstances((now) => ({ ...now, [id]: { instance, registered, from: originOf(extension) } }));
  });
}

function stop(id: string) {
  turns.set(id, (turns.get(id) ?? 0) + 1);
  const kept = instances()[id];
  if (!kept) return;
  batch(() => {
    setInstances(({ [id]: _, ...others }) => others);
    kept.registered.dispose();
    messageBox.unmark(id);
    closeDialogOf(id);
    store.forgetRequests(id);
  });
}

async function watch(id: string) {
  if (watched.has(id)) return;
  watched.add(id);
  const changed = new Channel<null>();
  changed.onmessage = () => {
    if (!watched.has(id)) return;
    store.log(id, "tenhand", "Files changed, reloaded");
    void restart(id);
  };
  await invoke("watch_extension", { id, onChange: changed }).catch((reason) => {
    watched.delete(id);
    store.log(id, "error", `Can't follow its folder: ${reason}`);
  });
}

function unwatch(id: string) {
  if (watched.delete(id)) void invoke("unwatch_extension", { id });
}

export async function restart(id: string) {
  await store.refresh();
  const extension = store.ready(id);
  if (extension?.enabled && !extension.problem) await start(extension);
  else sync();
}

export function sync() {
  const all = store.all();
  for (const id of Object.keys(instances())) {
    const extension = store.ready(id);
    if (!extension?.enabled || extension.problem) stop(id);
  }
  for (const id of [...watched]) if (!store.get(id)?.linked) unwatch(id);
  for (const extension of all) {
    if (extension.linked) void watch(extension.id);
    if (!extension.enabled || extension.problem || !extension.manifest) continue;
    const ready = store.ready(extension.id)!;
    const running = instances()[extension.id];
    if (running?.from !== originOf(ready)) void start(ready);
    // Answers change without a restart.
    else running.instance.extension.allowed = extension.allowed;
  }
}

export function tellAbout(permission: string, event: string, payload: unknown) {
  for (const instance of allInstances()) {
    if (store.allowed(instance.extension.id, permission)) instance.tell(event, payload);
  }
}
