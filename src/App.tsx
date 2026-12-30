import { For, Show } from "solid-js";
import { Dynamic } from "solid-js/web";
import { activePage, overlays, pages, sidebar, sidebarShown, strips } from "./core";
import { ActivityBar } from "./ActivityBar";
import { PageMenu } from "./PageMenu";
import { TitleBar } from "./TitleBar";
import { Workspace } from "./Workspace";
import "./App.css";

function App() {
  const page = () => {
    const id = activePage.get();
    return id ? pages.get(id) : undefined;
  };
  const ownSidebar = () => page()?.sidebar;
  const sidebarOpen = () => !!ownSidebar() || (sidebarShown.get() && sidebar.all().length > 0 && !page()?.hidesSidebar);

  return (
    <div class="frame">
      <TitleBar />
      <For each={strips.all()}>{(strip) => <Dynamic component={strip.component} />}</For>
      <div class="shell">
        <ActivityBar edge={sidebarOpen()} />
        <Show when={sidebarOpen()}>
          <aside class="sidebar">
            <Show
              when={ownSidebar()}
              fallback={<For each={sidebar.all()}>{(section) => <Dynamic component={section.component} />}</For>}
            >
              {(component) => <Dynamic component={component()} />}
            </Show>
          </aside>
        </Show>
        <main
          class="main"
          classList={{ "workspace-host": !page() || !!page()?.aboveWorkspace, "with-bar": !!page()?.aboveWorkspace }}
        >
          <Show when={page()?.aboveWorkspace && page()}>{(shown) => <Dynamic component={shown().component} />}</Show>
          <div class="workspace-layer" hidden={!!page() && !page()?.aboveWorkspace}>
            <Workspace />
          </div>
          <Show when={!page()?.aboveWorkspace && page()}>{(shown) => <Dynamic component={shown().component} />}</Show>
        </main>
      </div>
      <For each={overlays.all()}>{(overlay) => <Dynamic component={overlay.component} />}</For>
      <PageMenu />
    </div>
  );
}

export default App;
