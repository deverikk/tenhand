import { createResource, createRoot, createSignal, onCleanup, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { exitDialog } from "../../ui/motion";
import { copyPicture, savePng, saveSvg } from "./diagramFiles";
import { drawDiagram, isDrawing, shade, shadeFor, type Drawing } from "./diagrams";
import "../../ui/Confirm.css";
import "./AttachmentViewer.css";
import "./DiagramViewer.css";

export const diagramViewer = createRoot(() => {
  const [shown, setShown] = createSignal<string | null>(null);
  return { shown, show: (source: string) => setShown(source), close: () => setShown(null) };
});

const icon = (d: string) => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d={d} />
  </svg>
);

const SMALLEST = 0.1;
const LARGEST = 8;
const ZOOM_STEP = 1.25;
const MOVE = 60;
/** A small diagram grows to fill the window, but not until it looks coarse. */
const FIT_AT_MOST = 1.5;
const MARGIN = 24;

interface View {
  scale: number;
  x: number;
  y: number;
}

function Viewer(props: { source: string }) {
  let dialog!: HTMLDivElement;
  let canvas!: HTMLDivElement;
  const returnTo = document.activeElement as HTMLElement | null;
  const on = () => shadeFor(props.source, shade());
  const [drawing] = createResource(on, async (shade) => {
    const drawn = await drawDiagram(props.source, shade);
    return isDrawing(drawn) ? drawn : null;
  });
  // Null fits the window, also after its size changes.
  const [view, setView] = createSignal<View | null>(null);
  const [room, setRoom] = createSignal({ width: 0, height: 0 });
  const [message, setMessage] = createSignal("");

  const fitted = ({ width, height }: Drawing): View => {
    const box = room();
    const scale = Math.min((box.width - MARGIN) / width, (box.height - MARGIN) / height, FIT_AT_MOST);
    return { scale: Math.max(scale, SMALLEST), x: 0, y: 0 };
  };
  const now = (): View => {
    const drawn = drawing.latest;
    return view() ?? (drawn && room().width ? fitted(drawn) : { scale: 1, x: 0, y: 0 });
  };
  const zoom = (by: number, at = { x: 0, y: 0 }) => {
    const { scale, x, y } = now();
    const next = Math.min(LARGEST, Math.max(SMALLEST, scale * by));
    const k = next / scale;
    setView({ scale: next, x: at.x - (at.x - x) * k, y: at.y - (at.y - y) * k });
  };
  const move = (dx: number, dy: number) => {
    const { scale, x, y } = now();
    setView({ scale, x: x + dx, y: y + dy });
  };

  const close = () => {
    diagramViewer.close();
    if (returnTo?.isConnected) returnTo.focus();
  };
  const act = async (action: () => Promise<unknown>, done = "") => {
    setMessage("");
    try {
      await action();
      setMessage(done);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    }
  };

  onMount(() => {
    dialog.focus();
    const sizes = new ResizeObserver(() => setRoom({ width: canvas.clientWidth, height: canvas.clientHeight }));
    sizes.observe(canvas);
    onCleanup(() => sizes.disconnect());
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      // Ctrl+wheel would also zoom the whole app.
      e.stopPropagation();
      if (!e.ctrlKey) return move(-e.deltaX, -e.deltaY);
      const box = canvas.getBoundingClientRect();
      zoom(Math.exp(-e.deltaY * 0.0015), {
        x: e.clientX - box.left - box.width / 2,
        y: e.clientY - box.top - box.height / 2,
      });
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
  });

  const KEYS: Record<string, () => void> = {
    Escape: close,
    ArrowLeft: () => move(MOVE, 0),
    ArrowRight: () => move(-MOVE, 0),
    ArrowUp: () => move(0, MOVE),
    ArrowDown: () => move(0, -MOVE),
    "+": () => zoom(ZOOM_STEP),
    "=": () => zoom(ZOOM_STEP),
    "-": () => zoom(1 / ZOOM_STEP),
    "0": () => setView(null),
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Tab") {
      const buttons = [...dialog.querySelectorAll<HTMLElement>("button")];
      const at = buttons.indexOf(document.activeElement as HTMLElement);
      const next = at < 0 && e.shiftKey ? buttons.length - 1 : at + (e.shiftKey ? -1 : 1);
      buttons[(next + buttons.length) % buttons.length]?.focus();
    } else if (KEYS[e.key] && !e.altKey) KEYS[e.key]();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  let drag: { x: number; y: number } | null = null;

  return (
    <div class="confirm-layer" ref={exitDialog} onKeyDown={onKeyDown}>
      <div class="confirm-scrim" onPointerDown={close} />
      <div
        class="attachment-viewer diagram-viewer"
        role="dialog"
        aria-modal="true"
        aria-label="Diagram"
        tabIndex={-1}
        ref={dialog}
      >
        <div class="viewer-head">
          <b>Diagram</b>
          <button
            type="button"
            class="viewer-icon"
            aria-label="Zoom out"
            data-tip="Zoom out"
            onClick={() => zoom(1 / ZOOM_STEP)}
          >
            {icon("M4 8h8")}
          </button>
          <span class="diagram-percent">{Math.round(now().scale * 100)}%</span>
          <button
            type="button"
            class="viewer-icon"
            aria-label="Zoom in"
            data-tip="Zoom in"
            onClick={() => zoom(ZOOM_STEP)}
          >
            {icon("M4 8h8M8 4v8")}
          </button>
          <button type="button" class="viewer-button" onClick={() => setView(null)}>
            Fit
          </button>
          <button type="button" class="viewer-icon" aria-label="Close" onClick={close}>
            {icon("M4.5 4.5l7 7m0-7l-7 7")}
          </button>
        </div>
        <div
          class="diagram-canvas"
          classList={{ light: on() === "light" }}
          ref={canvas}
          onPointerDown={(e) => {
            drag = { x: e.clientX, y: e.clientY };
            canvas.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (!drag) return;
            move(e.clientX - drag.x, e.clientY - drag.y);
            drag = { x: e.clientX, y: e.clientY };
          }}
          onPointerUp={() => (drag = null)}
          onPointerCancel={() => (drag = null)}
        >
          <Show when={drawing.latest}>
            {(drawn) => (
              <img
                src={drawn().url}
                alt={props.source}
                draggable={false}
                style={{
                  width: `${drawn().width * now().scale}px`,
                  height: `${drawn().height * now().scale}px`,
                  transform: `translate(calc(-50% + ${now().x}px), calc(-50% + ${now().y}px))`,
                }}
              />
            )}
          </Show>
        </div>
        <div class="viewer-foot">
          <button
            type="button"
            class="viewer-button"
            onClick={() => void act(() => copyPicture(props.source), "Copied")}
          >
            Copy as picture
          </button>
          <button
            type="button"
            class="viewer-button"
            onClick={() => void act(() => navigator.clipboard.writeText(props.source), "Copied")}
          >
            Copy text
          </button>
          <span class="diagram-message" role="status">
            {message()}
          </span>
          <button type="button" class="viewer-button" onClick={() => void act(() => savePng(props.source))}>
            Save as PNG…
          </button>
          <button type="button" class="viewer-button" onClick={() => void act(() => saveSvg(props.source))}>
            Save as SVG…
          </button>
        </div>
      </div>
    </div>
  );
}

/** A diagram shown large over the window. */
export function DiagramViewer() {
  return (
    <Show when={diagramViewer.shown()} keyed>
      {(source) => (
        <Portal>
          <Viewer source={source} />
        </Portal>
      )}
    </Show>
  );
}
