/* @refresh reload */
// First, so an error while another module loads is recorded too.
import "./captureErrors";
import "@fontsource-variable/public-sans";
import { render } from "solid-js/web";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { activateFeature, events, followSystemClock, installKeybindings } from "./core";
import { builtinFeatures } from "./features";
import { trackScrolling } from "./ui/scrollbars";
import { installTooltips } from "./ui/tooltips";
import App from "./App";

trackScrolling();
installTooltips();
void followSystemClock();

for (const feature of builtinFeatures) activateFeature(feature);
events.emit("app.ready", { features: builtinFeatures.map((f) => f.id) });

render(() => <App />, document.getElementById("root") as HTMLElement);

// After render, so listeners that handle a key themselves run first and can preventDefault.
installKeybindings();

// The window starts hidden so it never shows a white frame before the theme paints.
requestAnimationFrame(() =>
  requestAnimationFrame(() =>
    getCurrentWindow()
      .show()
      .catch((error) => console.error("[app] could not show the window", error)),
  ),
);
