/* @refresh reload */
import "@fontsource-variable/public-sans";
import { render } from "solid-js/web";
import { activateFeature, events } from "./core";
import { builtinFeatures } from "./features";
import { trackScrolling } from "./ui/scrollbars";
import App from "./App";

trackScrolling();

for (const feature of builtinFeatures) activateFeature(feature);
events.emit("app.ready", { features: builtinFeatures.map((f) => f.id) });

render(() => <App />, document.getElementById("root") as HTMLElement);
