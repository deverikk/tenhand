import { getCurrentWindow } from "@tauri-apps/api/window";
import { createSignal, For, onCleanup } from "solid-js";
import { Dynamic } from "solid-js/web";
import { titleBar } from "./core";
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
      <svg class="titlebar-mark" viewBox="0 0 256 256" aria-hidden="true">
        <rect width="256" height="256" rx="60" fill="#1D1D1F" />
        <rect
          x="2"
          y="2"
          width="252"
          height="252"
          rx="58"
          fill="none"
          stroke="rgb(255 255 255 / 0.12)"
          stroke-width="4"
        />
        <g transform="translate(128 130) scale(0.8) translate(-128 -130)">
          <path d="M56 36 H200 A32 32 0 0 1 200 100 H160 L96 36 V100 H56 A32 32 0 0 1 56 36 Z" fill="#C8A97A" />
          <path d="M96 36 L160 100 V192 A32 32 0 0 1 96 192 Z" fill="#F5F5F7" />
        </g>
      </svg>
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
