import { For, Show } from "solid-js";
import { Dynamic } from "solid-js/web";
import { activePane, overlays, panes, sidebar, sidebarShown } from "./core";
import { ActivityBar } from "./ActivityBar";
import { TitleBar } from "./TitleBar";
import "./App.css";

function App() {
  const active = () => panes.get(activePane.get()) ?? panes.get("session") ?? panes.all()[0];
  const sidebarOpen = () => sidebarShown.get() && sidebar.all().length > 0 && !active()?.hidesSidebar;

  return (
    <div class="frame">
      <TitleBar />
      <div class="shell">
        <ActivityBar edge={sidebarOpen()} />
        <Show when={sidebarOpen()}>
          <aside class="sidebar">
            <For each={sidebar.all()}>{(section) => <Dynamic component={section.component} />}</For>
          </aside>
        </Show>
        <main class="main">
          <Show when={active()} fallback={<p class="muted">No panes registered.</p>}>
            {(pane) => <Dynamic component={pane().component} />}
          </Show>
        </main>
      </div>
      <For each={overlays.all()}>{(overlay) => <Dynamic component={overlay.component} />}</For>
    </div>
  );
}

export default App;
