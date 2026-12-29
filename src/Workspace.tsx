import { createEffect, createMemo, createSignal, on, onCleanup, onMount, Show, type JSX } from "solid-js";
import { Dynamic, render } from "solid-js/web";
import {
  createDockview,
  type DockviewApi,
  type DockviewTheme,
  type GroupPanelPartInitParameters,
  type IContentRenderer,
  type IGroupHeaderProps,
  type IHeaderActionsRenderer,
  type ITabRenderer,
  type SerializedDockview,
  type TabPartInitParameters,
} from "dockview";
import "dockview/dist/styles/dockview.css";
import {
  commands,
  forgetLayout,
  loadLayout,
  loadPaneSizes,
  paneKeeper,
  panes,
  saveLayout,
  savePaneSizes,
  workspace,
  type PanePlace,
  type PaneSpot,
  type PaneType,
  executeCommand,
  ownWindow,
} from "./core";
import "./Workspace.css";

const theme: DockviewTheme = {
  name: "tenhand",
  className: "dock-theme",
  gap: 4,
  dndOverlayMounting: "absolute",
  dndPanelOverlay: "content",
  dndTabIndicator: "line",
};

const SAVE_DELAY_MS = 300;

const DIRECTION: Record<Exclude<PanePlace, "center">, "right" | "below"> = { right: "right", bottom: "below" };

class SolidPart {
  readonly element = document.createElement("div");
  private dispose?: () => void;

  constructor(className: string) {
    this.element.className = className;
  }

  mount(view: () => JSX.Element) {
    this.dispose?.();
    this.dispose = render(view, this.element);
  }

  unmount() {
    this.dispose?.();
    this.dispose = undefined;
  }
}

class PaneContent implements IContentRenderer {
  private readonly part = new SolidPart("pane-body");

  constructor(private readonly typeId: string) {}

  get element() {
    return this.part.element;
  }

  init(params: GroupPanelPartInitParameters) {
    const typeId = this.typeId;
    this.part.mount(() => (
      <Show
        when={panes.get(typeId)}
        fallback={
          <Show
            when={paneKeeper()?.keeps(typeId) && paneKeeper()}
            fallback={<p class="pane-missing muted">This pane is no longer available.</p>}
          >
            {(keeper) => <Dynamic component={keeper().component} typeId={typeId} />}
          </Show>
        }
      >
        {(type) => (
          <Dynamic
            component={type().component}
            params={params.params}
            setTitle={(t: string) => params.api.setTitle(t)}
          />
        )}
      </Show>
    ));
  }

  dispose() {
    this.part.unmount();
  }
}

class PaneTab implements ITabRenderer {
  private readonly part = new SolidPart("pane-tab");

  get element() {
    return this.part.element;
  }

  init(params: TabPartInitParameters) {
    const { api } = params;
    const [title, setTitle] = createSignal(api.title ?? "");
    const sub = api.onDidTitleChange((e) => setTitle(e.title));
    const type = () => panes.get(params.params?.type as string);
    const closable = () => type()?.closable !== false;

    this.part.element.addEventListener("auxclick", (e) => {
      if (e.button === 1 && closable()) api.close();
    });
    this.part.mount(() => {
      onCleanup(() => sub.dispose());
      return (
        <>
          <Show when={type()}>{(t) => <Dynamic component={t().icon} />}</Show>
          <span class="pane-tab-title">{title()}</span>
          <Show when={type()?.place !== "center" && workspace.showing()}>
            {(session) => <span class="pane-tab-session">{session()}</span>}
          </Show>
          <Show when={!ownWindow && type()?.movable}>
            <button
              type="button"
              class="pane-tab-close"
              aria-label={`Move ${title()} into its own window`}
              data-tip="Move into its own window"
              tabIndex={-1}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                void executeCommand("session.openWindow", { pane: type()!.id });
              }}
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M6.5 4H3v9h9V9.5M8.5 3H13v4.5M13 3 7.5 8.5" />
              </svg>
            </button>
          </Show>
          <Show when={closable()}>
            <button
              type="button"
              class="pane-tab-close"
              aria-label={`Close ${title()}`}
              tabIndex={-1}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                api.close();
              }}
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
              </svg>
            </button>
          </Show>
        </>
      );
    });
  }

  dispose() {
    this.part.unmount();
  }
}

class StripEnd implements IHeaderActionsRenderer {
  private readonly part = new SolidPart("strip-end");

  get element() {
    return this.part.element;
  }

  init({ containerApi, group }: IGroupHeaderProps) {
    this.part.mount(() => {
      const [ids, setIds] = createSignal<string[]>([]);
      const sync = () => setIds(group.panels.map((panel) => panel.id));
      sync();
      const changed = containerApi.onDidLayoutChange(sync);
      onCleanup(() => changed.dispose());
      const end = createMemo(() => ids().flatMap((id) => panes.get(id)?.stripEnd ?? [])[0]);
      return <Show when={end()}>{(component) => <Dynamic component={component()} />}</Show>;
    });
  }

  dispose() {
    this.part.unmount();
  }
}

/** How wide a window of its own has to be for a pane beside the chat. A narrower one shows it as a tab. */
const ROOM_FOR_TWO = 900;

function openPane(api: DockviewApi, type: PaneType, spot?: PaneSpot) {
  const existing = api.getPanel(type.id);
  if (existing) return existing;
  const beside = !ownWindow || window.innerWidth >= ROOM_FOR_TWO;
  const place = type.place === "right" && !beside ? "center" : (type.place ?? "center");
  const below = spot?.below && api.getPanel(spot.below);
  const tabWith = spot?.tabWith && api.getPanel(spot.tabWith);
  return api.addPanel({
    id: type.id,
    component: type.id,
    tabComponent: "pane",
    title: type.title,
    params: { type: type.id },
    renderer: type.staysLoaded ? ("always" as const) : undefined,
    ...(tabWith
      ? { position: { referencePanel: tabWith, direction: "within" as const } }
      : below
        ? { position: { referencePanel: below, direction: "below" as const } }
        : place === "center"
          ? {}
          : { position: { direction: DIRECTION[place] } }),
  });
}

export function Workspace() {
  let host!: HTMLDivElement;
  let api: DockviewApi | undefined;

  onMount(() => {
    const dock = createDockview(host, {
      theme,
      // Tauri's native file drop swallows HTML5 drag events on Windows.
      dndStrategy: "pointer",
      disableFloatingGroups: true,
      // Panes go to the right or bottom by dropping on a pane's half; a whole-layout edge has no place in the design.
      dndEdges: false,
      noPanelsOverlay: "emptyGroup",
      createComponent: ({ name }) => new PaneContent(name),
      createTabComponent: () => new PaneTab(),
      createRightHeaderActionComponent: () => new StripEnd(),
    });
    api = dock;
    const syncOnScreen = () => workspace.setOnScreen(dock.groups.flatMap((group) => group.activePanel?.id ?? []));
    const syncOpen = () => {
      workspace.setOpen(dock.panels.map((panel) => panel.id));
      syncOnScreen();
    };

    let scope = workspace.scope();
    let sizes = loadPaneSizes(scope);
    let restoring = false;
    let opening = false;
    let saveTimer: ReturnType<typeof setTimeout> | undefined;
    const save = () => {
      clearTimeout(saveTimer);
      saveTimer = undefined;
      saveLayout(scope, dock.toJSON());
    };
    const placeOf = (id: string) => panes.get(id)?.place ?? "center";
    const recordSizes = () => {
      let changed = false;
      for (const panel of dock.panels) {
        const place = placeOf(panel.id);
        // A docked pane tabbed into the center group would record the center's size.
        if (place === "center" || panel.group.panels.some((other) => placeOf(other.id) === "center")) continue;
        const size = place === "bottom" ? panel.group.api.height : panel.group.api.width;
        if (size > 0 && sizes[panel.id] !== size) {
          sizes[panel.id] = size;
          changed = true;
        }
      }
      if (changed) savePaneSizes(scope, sizes);
    };
    const open = (type: PaneType, spot?: PaneSpot) => {
      const existing = dock.getPanel(type.id);
      if (existing) return existing;
      opening = true;
      try {
        const panel = openPane(dock, type, spot);
        const size = sizes[type.id];
        if (spot?.below || spot?.tabWith) return panel;
        if (size && type.place === "bottom") panel.group.api.setSize({ height: size });
        else if (size && type.place === "right") panel.group.api.setSize({ width: size });
        return panel;
      } finally {
        opening = false;
        scheduleSave();
      }
    };
    const scheduleSave = () => {
      if (restoring || opening) return;
      recordSizes();
      clearTimeout(saveTimer);
      saveTimer = setTimeout(save, SAVE_DELAY_MS);
    };
    const restore = (layout: unknown) => {
      restoring = true;
      try {
        if (layout) dock.fromJSON(layout as SerializedDockview);
        else dock.clear();
      } catch (error) {
        console.error("[workspace] could not restore the saved layout", error);
        dock.clear();
      } finally {
        for (const type of panes.all()) if (type.opensByDefault) openPane(dock, type);
        restoring = false;
        syncOpen();
      }
    };

    restore(loadLayout(scope));
    const added = dock.onDidAddPanel(syncOpen);
    const removed = dock.onDidRemovePanel(syncOpen);
    const changed = dock.onDidLayoutChange(() => {
      syncOnScreen();
      scheduleSave();
    });
    createEffect(
      on(
        workspace.scope,
        (next) => {
          if (next === scope) return;
          if (saveTimer !== undefined) save();
          scope = next;
          sizes = loadPaneSizes(next);
          restore(loadLayout(next));
        },
        { defer: true },
      ),
    );
    const detach = workspace.attach({
      open(typeId, spot) {
        const type = panes.get(typeId);
        if (type) open(type, spot).api.setActive();
      },
      close: (typeId) => dock.getPanel(typeId)?.api.close(),
      reset() {
        forgetLayout(scope);
        restore(null);
      },
    });
    const resetCommand = commands.register({
      id: "layout.reset",
      title: "Reset layout",
      description: "Put this project's panes back where they start",
      category: "Project",
      palette: true,
      run: () => workspace.reset(),
    });
    onCleanup(() => {
      if (saveTimer !== undefined) save();
      resetCommand.dispose();
      detach();
      added.dispose();
      removed.dispose();
      changed.dispose();
      api = undefined;
      dock.dispose();
    });
  });

  createEffect(() => {
    const types = panes.all();
    if (!api) return;
    for (const type of types) if (type.opensByDefault) openPane(api, type);
    for (const panel of [...api.panels]) {
      if (!panes.get(panel.id) && !paneKeeper()?.keeps(panel.id)) panel.api.close();
    }
  });

  return <div class="workspace" ref={host} />;
}
