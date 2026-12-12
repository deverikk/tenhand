/* @refresh reload */
import "@fontsource-variable/public-sans";
import { render } from "solid-js/web";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { activateFeature, events } from "./core";
import { builtinFeatures } from "./features";
import { trackScrolling } from "./ui/scrollbars";
import App from "./App";

trackScrolling();

for (const feature of builtinFeatures) activateFeature(feature);
events.emit("app.ready", { features: builtinFeatures.map((f) => f.id) });

render(() => <App />, document.getElementById("root") as HTMLElement);

// The window starts hidden so it never shows a white frame before the theme paints.
requestAnimationFrame(() =>
  requestAnimationFrame(() =>
    getCurrentWindow()
      .show()
      .catch((error) => console.error("[app] could not show the window", error)),
  ),
);
