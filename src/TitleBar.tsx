import { getCurrentWindow } from "@tauri-apps/api/window";
import { createSignal, For, onCleanup } from "solid-js";
import { Dynamic } from "solid-js/web";
import { titleBar } from "./core";
import { AppMark } from "./ui/AppMark";
import "./TitleBar.css";

export function TitleBar() {
  const window = getCurrentWindow();
  const [maximized, setMaximized] = createSignal(false);
  const sync = () => void window.isMaximized().then(setMaximized);
  sync();
  const resized = window.onResized(sync);
  onCleanup(() => void resized.then((stop) => stop()));
  const at = (placement: "center" | "end") => titleBar.all().filter((item) => (item.placement ?? "end") === placement);

  return (
    <header class="titlebar">
      <AppMark class="titlebar-mark" />
      <div class="titlebar-drag" data-tauri-drag-region />
      <div class="titlebar-center">
        <For each={at("center")}>{(item) => <Dynamic component={item.component} />}</For>
      </div>
      <div class="titlebar-items">
        <For each={at("end")}>{(item) => <Dynamic component={item.component} />}</For>
      </div>
      <div class="titlebar-window">
        <button type="button" aria-label="Minimize" onClick={() => void window.minimize()}>
          <svg viewBox="0 0 10 10" aria-hidden="true">
            <path d="M0 5h10" />
          </svg>
        </button>
        <button
          type="button"
          aria-label={maximized() ? "Restore" : "Maximize"}
          onClick={() => void window.toggleMaximize()}
        >
          <svg viewBox="0 0 10 10" aria-hidden="true">
            {maximized() ? <path d="M.5 2.5h7v7h-7zM2.5 2.5v-2h7v7h-2" /> : <rect x=".5" y=".5" width="9" height="9" />}
          </svg>
        </button>
        <button type="button" class="titlebar-close" aria-label="Close" onClick={() => void window.close()}>
          <svg viewBox="0 0 10 10" aria-hidden="true">
            <path d="M0 0l10 10M10 0 0 10" />
          </svg>
        </button>
      </div>
    </header>
  );
}
