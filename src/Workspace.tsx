import { createEffect, createSignal, on, onCleanup, onMount, Show, type JSX } from "solid-js";
import { Dynamic, render } from "solid-js/web";
import {
  createDockview,
  type DockviewApi,
  type DockviewTheme,
  type GroupPanelPartInitParameters,
  type IContentRenderer,
  type ITabRenderer,
  type SerializedDockview,
  type TabPartInitParameters,
} from "dockview";
import "dockview/dist/styles/dockview.css";
import {
  commands,
  forgetLayout,
  loadLayout,
  panes,
  saveLayout,
  workspace,
  type PanePlace,
  type PaneType,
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
      <Show when={panes.get(typeId)} fallback={<p class="pane-missing muted">This pane is no longer available.</p>}>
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

function openPane(api: DockviewApi, type: PaneType) {
  const existing = api.getPanel(type.id);
  if (existing) return existing;
  const place = type.place ?? "center";
  return api.addPanel({
    id: type.id,
    component: type.id,
    tabComponent: "pane",
    title: type.title,
    params: { type: type.id },
    ...(place === "center" ? {} : { position: { direction: DIRECTION[place] } }),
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
    });
    api = dock;
    const syncOpen = () => workspace.setOpen(dock.panels.map((panel) => panel.id));

    let scope = workspace.scope();
    let restoring = false;
    let saveTimer: ReturnType<typeof setTimeout> | undefined;
    const save = () => {
      clearTimeout(saveTimer);
      saveTimer = undefined;
      saveLayout(scope, dock.toJSON());
    };
    const scheduleSave = () => {
      if (restoring) return;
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
    const changed = dock.onDidLayoutChange(scheduleSave);
    createEffect(
      on(
        workspace.scope,
        (next) => {
          if (next === scope) return;
          if (saveTimer !== undefined) save();
          scope = next;
          restore(loadLayout(next));
        },
        { defer: true },
      ),
    );
    const detach = workspace.attach({
      open(typeId) {
        const type = panes.get(typeId);
        if (type) openPane(dock, type).api.setActive();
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
    for (const panel of [...api.panels]) if (!panes.get(panel.id)) panel.api.close();
  });

  return <div class="workspace" ref={host} />;
}
