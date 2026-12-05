import { Show } from "solid-js";
import { Dynamic } from "solid-js/web";
import { panes } from "./core";
import "./App.css";

function App() {
  const active = () => panes.get("welcome") ?? panes.all()[0];

  return (
    <main class="shell">
      <Show when={active()} fallback={<p class="muted">No panes registered.</p>}>
        {(pane) => <Dynamic component={pane().component} />}
      </Show>
    </main>
  );
}

export default App;
