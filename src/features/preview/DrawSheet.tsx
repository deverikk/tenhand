import { createSignal, For, Match, onMount, Show, Switch } from "solid-js";
import { Segmented } from "../../ui/Segmented";
import { arrowPath, boxBetween, isSlip, penPath, type Drawing, type DrawTool, type Mark, type Point } from "./marks";
import "./DrawSheet.css";

const TOOLS: { value: DrawTool; label: string }[] = [
  { value: "pen", label: "Pen" },
  { value: "arrow", label: "Arrow" },
  { value: "box", label: "Box" },
  { value: "text", label: "Text" },
];

// One red that stands out on any page, whatever the app's theme.
const RED = "#e5342b";
const LINE = 3;
const HEAD = 14;
const LETTERS = 18;
const SLIP = 4;

export function DrawBar(props: { drawing: Drawing; onCancel(): void; onDone(): void }) {
  const none = () => !props.drawing.marks().length;
  return (
    <div class="draw-bar">
      <Segmented label="Draw with" value={props.drawing.tool()} options={TOOLS} onChange={props.drawing.setTool} />
      <span class="draw-gap" />
      <button
        type="button"
        class="preview-tool"
        aria-label="Take the last mark back"
        data-tip="Take the last mark back (Ctrl+Z)"
        disabled={none()}
        onClick={() => props.drawing.undo()}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M6 3.5 3 6.5l3 3M3 6.5h6.5a3.5 3.5 0 0 1 0 7H7" />
        </svg>
      </button>
      <button type="button" class="strip-button" onClick={() => props.onCancel()}>
        Cancel
      </button>
      <button type="button" class="strip-button primary" disabled={none()} onClick={() => props.onDone()}>
        Done
      </button>
    </div>
  );
}

/** The page held still, at the size it had, with the marks on it. */
export function DrawSheet(props: {
  drawing: Drawing;
  size: { width: number; height: number };
  onCancel(): void;
  sheetRef(sheet: SVGSVGElement): void;
}) {
  let area!: HTMLDivElement;
  let sheet!: SVGSVGElement;
  const { drawing } = props;
  const { still } = drawing;
  const [draft, setDraft] = createSignal<Mark | null>(null);
  const [writing, setWriting] = createSignal<{ at: Point; left: number; top: number } | null>(null);
  const scale = still.sharpness;

  onMount(() => area.focus());

  const pointAt = (e: PointerEvent): Point => {
    const { x, y } = new DOMPoint(e.clientX, e.clientY).matrixTransform(sheet.getScreenCTM()!.inverse());
    return { x: Math.min(Math.max(x, 0), still.width), y: Math.min(Math.max(y, 0), still.height) };
  };
  const down = (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const start = pointAt(e);
    const tool = drawing.tool();
    if (tool === "text") {
      const box = area.getBoundingClientRect();
      // Leaving the field that is open keeps its word first.
      (document.activeElement as HTMLElement | null)?.blur();
      return void setWriting({ at: start, left: e.clientX - box.left, top: e.clientY - box.top });
    }
    area.focus();
    sheet.setPointerCapture(e.pointerId);
    setDraft(tool === "pen" ? { tool, points: [start] } : { tool, from: start, to: start });
  };
  const move = (e: PointerEvent) => {
    const mark = draft();
    if (!mark || mark.tool === "text") return;
    if (mark.tool !== "pen") return void setDraft({ ...mark, to: pointAt(e) });
    setDraft({ ...mark, points: [...mark.points, pointAt(e)] });
  };
  const up = () => {
    const mark = draft();
    setDraft(null);
    if (mark && !isSlip(mark, SLIP * scale)) drawing.add(mark);
  };
  const write = (text: string) => {
    const open = writing();
    if (!open) return;
    setWriting(null);
    const mark: Mark = { tool: "text", at: open.at, text: text.trim() };
    if (!isSlip(mark, 0)) drawing.add(mark);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") props.onCancel();
    else if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === "z") drawing.undo();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const View = (view: { mark: Mark }) => {
    const box = () => {
      const { mark } = view;
      return mark.tool === "box" ? boxBetween(mark.from, mark.to) : null;
    };
    const path = () => {
      const { mark } = view;
      if (mark.tool === "pen") return penPath(mark.points);
      return mark.tool === "arrow" ? arrowPath(mark.from, mark.to, HEAD * scale) : null;
    };
    const words = () => (view.mark.tool === "text" ? view.mark : null);
    const line = { fill: "none", stroke: RED, "stroke-width": LINE * scale } as const;
    return (
      <Switch>
        <Match when={path()}>{(d) => <path d={d()} {...line} stroke-linecap="round" stroke-linejoin="round" />}</Match>
        <Match when={box()}>{(rect) => <rect {...rect()} {...line} rx={2 * scale} />}</Match>
        <Match when={words()}>
          {(mark) => (
            <text
              x={mark().at.x}
              y={mark().at.y}
              fill={RED}
              stroke="#fff"
              stroke-width={LINE * scale}
              stroke-linejoin="round"
              paint-order="stroke"
              dominant-baseline="central"
              font-family="Segoe UI, sans-serif"
              font-size={`${LETTERS * scale}`}
              font-weight="600"
            >
              {mark().text}
            </text>
          )}
        </Match>
      </Switch>
    );
  };

  return (
    <div class="draw-sheet" ref={area} tabIndex={-1} onKeyDown={onKeyDown}>
      <svg
        ref={(el) => {
          sheet = el;
          props.sheetRef(el);
        }}
        viewBox={`0 0 ${still.width} ${still.height}`}
        role="img"
        aria-label={`Picture of the page, ${drawing.marks().length} marks`}
        style={{ width: `min(100%, ${props.size.width}px)`, height: `min(100%, ${props.size.height}px)` }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={() => setDraft(null)}
      >
        <image href={still.url} width={still.width} height={still.height} />
        <For each={drawing.marks()}>{(mark) => <View mark={mark} />}</For>
        <Show when={draft()}>{(mark) => <View mark={mark()} />}</Show>
      </svg>
      <Show when={writing()} keyed>
        {(place) => (
          <input
            class="draw-text"
            aria-label="Text on the picture"
            maxLength={120}
            style={{ left: `${place.left}px`, top: `${place.top}px` }}
            ref={(el) => queueMicrotask(() => el.focus())}
            onBlur={(e) => write(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") e.currentTarget.value = "";
              if (e.key !== "Escape" && e.key !== "Enter") return e.stopPropagation();
              e.preventDefault();
              e.stopPropagation();
              area.focus();
            }}
          />
        )}
      </Show>
    </div>
  );
}
