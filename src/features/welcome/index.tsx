import { createSignal, onCleanup } from "solid-js";
import { events, executeCommand, type Feature } from "../../core";

declare module "../../core/events" {
  interface EventMap {
    "welcome.signalled": { count: number };
  }
}

let signals = 0;

function WelcomePane() {
  const [count, setCount] = createSignal(signals);
  const sub = events.on("welcome.signalled", (e) => setCount(e.payload.count));
  onCleanup(() => sub.dispose());

  return (
    <section class="welcome">
      <h1>Navarch</h1>
      <p class="tagline">Command your fleet of agents.</p>
      <button onClick={() => executeCommand("welcome.signal")}>Signal the fleet</button>
      <p class="muted">Signals sent: {count()}</p>
    </section>
  );
}

export const welcomeFeature: Feature = {
  id: "welcome",
  activate(ctx) {
    ctx.registerPane({ id: "welcome", title: "Welcome", component: WelcomePane });
    ctx.registerCommand({
      id: "welcome.signal",
      title: "Signal the fleet",
      category: "Welcome",
      run: () => ctx.events.emit("welcome.signalled", { count: ++signals }),
    });
  },
};
