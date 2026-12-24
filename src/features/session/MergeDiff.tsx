import { getChunks, getOriginalDoc, MergeView, uncollapseUnchanged, unifiedMergeView } from "@codemirror/merge";
import { LanguageDescription, syntaxHighlighting } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import {
  Compartment,
  EditorState,
  RangeSetBuilder,
  StateEffect,
  StateField,
  type Extension,
  type Text,
} from "@codemirror/state";
import { Decoration, EditorView, keymap, lineNumbers, WidgetType, type DecorationSet } from "@codemirror/view";
import { classHighlighter } from "@lezer/highlight";
import { createEffect, createSignal, onCleanup, onMount, Show, type JSX } from "solid-js";
import { render } from "solid-js/web";
import {
  clampLine,
  newLineFor,
  pairedLine,
  threadKey,
  threadLine,
  threadOrder,
  threadSide,
  threadVersion,
  type Chunk,
  type CommentSide,
  type CommentTarget,
  type Thread,
} from "./comments";
import { meets, newLines, type Lines } from "./discard";
import type { DiffHandle, DiffNav } from "./diffNav";
import type { DiffLayout } from "./review";
import "./MergeDiff.css";

const COLLAPSE = { margin: 3, minSize: 6 };
const BAR_HEIGHT = 34;
const SAME_PLACE_MS = 5000;
/** How long a jump keeps correcting itself while the lines around it get their real heights. */
const SETTLE_MS = 400;

/** Where the last diff was scrolled to, so reading a file again after a change doesn't jump to its top. */
let leftAt = { path: "", top: 0, at: 0 };

export interface DiscardLines {
  /** Where the file differs from the last commit. */
  lines: Lines[];
  offReason?: string;
  run(lines: Lines): void;
}

interface Bar {
  chunk: Chunk;
  number: number;
  of: number;
  top: number;
}

const disposers = new WeakMap<HTMLElement, () => void>();

/** A comment on an unchanged line makes one side taller, so the other side gets an empty block of the same height. */
class Heights {
  private sizes = new Map<string, number>();
  private ghosts = new Map<string, Set<{ dom: HTMLElement; view: EditorView }>>();

  set(key: string, height: number) {
    if (this.sizes.get(key) === height) return;
    this.sizes.set(key, height);
    for (const ghost of this.ghosts.get(key) ?? []) {
      ghost.dom.style.height = `${height}px`;
      ghost.view.requestMeasure();
    }
  }

  watch(key: string, dom: HTMLElement, view: EditorView) {
    dom.style.height = `${this.sizes.get(key) ?? 0}px`;
    const entry = { dom, view };
    const set = this.ghosts.get(key) ?? new Set();
    set.add(entry);
    this.ghosts.set(key, set);
    return () => set.delete(entry);
  }
}

class ThreadWidget extends WidgetType {
  constructor(
    readonly thread: Thread,
    readonly show: (thread: Thread) => JSX.Element,
    readonly heights: Heights,
  ) {
    super();
  }

  eq(other: ThreadWidget) {
    return (
      threadKey(other.thread) === threadKey(this.thread) && threadVersion(other.thread) === threadVersion(this.thread)
    );
  }

  toDOM(view: EditorView) {
    const dom = document.createElement("div");
    dom.className = "comment-thread";
    const unrender = render(() => this.show(this.thread), dom);
    // CodeMirror doesn't see a widget change size, and the merge view lines the sides up from its heights.
    const resize = new ResizeObserver(() => {
      view.requestMeasure();
      this.heights.set(threadKey(this.thread), dom.offsetHeight);
    });
    resize.observe(dom);
    disposers.set(dom, () => {
      resize.disconnect();
      unrender();
    });
    return dom;
  }

  destroy(dom: HTMLElement) {
    disposers.get(dom)?.();
  }

  ignoreEvent() {
    return true;
  }
}

class GhostWidget extends WidgetType {
  constructor(
    readonly key: string,
    readonly heights: Heights,
  ) {
    super();
  }

  eq(other: GhostWidget) {
    return other.key === this.key;
  }

  toDOM(view: EditorView) {
    const dom = document.createElement("div");
    dom.className = "comment-ghost";
    dom.setAttribute("aria-hidden", "true");
    disposers.set(dom, this.heights.watch(this.key, dom, view));
    return dom;
  }

  destroy(dom: HTMLElement) {
    disposers.get(dom)?.();
  }
}

interface Placed {
  line: number;
  thread: Thread;
  ghost?: boolean;
}

const setThreads = StateEffect.define<Placed[]>();

function threadField(show: (thread: Thread) => JSX.Element, heights: Heights) {
  return StateField.define<DecorationSet>({
    create: () => Decoration.none,
    update(decorations, tr) {
      for (const effect of tr.effects) {
        if (!effect.is(setThreads)) continue;
        const builder = new RangeSetBuilder<Decoration>();
        const placed = [...effect.value].sort(
          (a, b) => a.line - b.line || threadOrder(a.thread) - threadOrder(b.thread),
        );
        placed.forEach(({ line, thread, ghost }, index) => {
          const at = tr.state.doc.line(clampLine(line, tr.state.doc.lines)).to;
          const widget = ghost ? new GhostWidget(threadKey(thread), heights) : new ThreadWidget(thread, show, heights);
          builder.add(at, at, Decoration.widget({ widget, block: true, side: 1 + index }));
        });
        return builder.finish();
      }
      return decorations.map(tr.changes);
    },
    provide: (field) => EditorView.decorations.from(field),
  });
}

function targetFrom(state: EditorState, side: CommentSide, fromLine: number, toLine: number): CommentTarget {
  const doc = state.doc;
  const line = clampLine(Math.min(fromLine, toLine), doc.lines);
  const endLine = clampLine(Math.max(fromLine, toLine), doc.lines);
  const snippet = doc.sliceString(doc.line(line).from, doc.line(endLine).to);
  return { side, line, endLine, snippet };
}

function commenting(side: CommentSide, onStart: (target: CommentTarget) => void): Extension {
  return [
    lineNumbers({
      domEventHandlers: {
        mousedown(view, block, event) {
          if ((event as MouseEvent).button !== 0) return false;
          const line = view.state.doc.lineAt(block.from).number;
          onStart(targetFrom(view.state, side, line, line));
          return true;
        },
      },
    }),
    keymap.of([
      {
        key: "c",
        run(view) {
          const { from, to, empty } = view.state.selection.main;
          if (empty) return false;
          const doc = view.state.doc;
          onStart(targetFrom(view.state, side, doc.lineAt(from).number, doc.lineAt(Math.max(from, to - 1)).number));
          return true;
        },
      },
    ]),
  ];
}

function lineChunks(state: EditorState, original: Text): Chunk[] {
  const doc = state.doc;
  const lineOf = (text: Text, from: number, to: number) => {
    const first = text.lineAt(Math.min(from, text.length)).number;
    const last = to > from ? text.lineAt(Math.min(to - 1, text.length)).number : first - 1;
    return [first, last] as const;
  };
  return (getChunks(state)?.chunks ?? []).map((chunk) => {
    const [fromA, toA] = lineOf(original, chunk.fromA, chunk.toA);
    const [fromB, toB] = lineOf(doc, chunk.fromB, chunk.toB);
    return { fromA, toA, fromB, toB };
  });
}

export function MergeDiff(props: {
  path: string;
  before: string;
  after: string;
  layout: DiffLayout;
  beforeLabel: string;
  afterLabel: string;
  threads: Thread[];
  showThread(thread: Thread): JSX.Element;
  onComment(target: CommentTarget): void;
  discard?: DiscardLines;
  nav?: DiffNav;
}) {
  let host!: HTMLDivElement;
  let barEl: HTMLDivElement | undefined;
  const [bar, setBar] = createSignal<Bar | null>(null);
  const language = new Compartment();
  // The merge view drops height changes that land while a measure of its own is pending, unless told it must measure.
  let remeasure = () => {};
  const heights = new Heights();
  const threads = threadField((thread) => props.showThread(thread), heights);
  let views: { view: EditorView; side: CommentSide | "unified" }[] = [];
  let pairChunks = (): Chunk[] => [];
  let destroy = () => {};
  let gone = false;

  const base = (side: CommentSide) => [
    // Read-only but still focusable, so a selection can take the comment key.
    EditorState.readOnly.of(true),
    EditorState.phrases.of({ "$ unchanged lines": "Show $ unchanged lines" }),
    commenting(side, (target) => props.onComment(target)),
    syntaxHighlighting(classHighlighter),
    language.of([]),
    threads,
    EditorView.updateListener.of((update) => {
      if (update.heightChanged) remeasure();
      if (update.geometryChanged) settle();
      if (update.selectionSet && update.view.hasFocus) showBarAtCursor(update.view, side);
    }),
  ];

  const allChunks = () => {
    const [first] = views;
    if (first?.side !== "unified") return pairChunks();
    return lineChunks(first.view.state, getOriginalDoc(first.view.state));
  };

  /** Top and bottom of a change on one side, from the top of the host. */
  const edges = (view: EditorView, side: CommentSide | "unified", chunk: Chunk) => {
    const [from, to] = side === "old" ? [chunk.fromA, chunk.toA] : [chunk.fromB, chunk.toB];
    if (to < from && side !== "unified") return null;
    const doc = view.state.doc;
    const at = view.documentTop - host.getBoundingClientRect().top;
    const first = view.lineBlockAt(doc.line(clampLine(from, doc.lines)).from);
    const last = to < from ? first : view.lineBlockAt(doc.line(clampLine(to, doc.lines)).from);
    return { top: at + first.top, bottom: at + last.bottom };
  };

  const showBar = (chunks: Chunk[], index: number, bottom: number) => {
    const chunk = chunks[index];
    if (!props.discard?.lines.some((lines) => meets(lines, newLines(chunk)))) return setBar(null);
    const top = Math.max(0, Math.min(bottom, host.clientHeight - BAR_HEIGHT));
    setBar({ chunk, number: index + 1, of: chunks.length, top });
  };

  const showBarAtCursor = (view: EditorView, side: CommentSide) => {
    if (!props.discard && !props.nav) return;
    const line = view.state.doc.lineAt(view.state.selection.main.head).number;
    const chunks = allChunks();
    const index = chunks.findIndex((chunk) =>
      side === "old" ? chunk.fromA <= line && line <= chunk.toA : chunk.fromB <= line && line <= chunk.toB,
    );
    const at = views.find((one) => one.view === view);
    const box = at && index >= 0 && edges(view, at.side, chunks[index]);
    if (box) showBar(chunks, index, box.bottom);
    else setBar(null);
    if (box) {
      props.nav?.moved(index);
      frameChange(index);
    }
  };

  const showBarUnder = (event: MouseEvent) => {
    if (!props.discard || barEl?.contains(event.target as Node)) return;
    const at = views.find(({ view }) => view.dom.contains(event.target as Node));
    if (!at) return;
    const y = event.clientY - host.getBoundingClientRect().top;
    const chunks = allChunks();
    const boxes = chunks.map((chunk) => edges(at.view, at.side, chunk));
    // The bar sits right below its change, so the way there still counts as being on it.
    const index = [0, BAR_HEIGHT]
      .map((extra) => boxes.findIndex((box) => box && box.top <= y && y < box.bottom + extra))
      .find((found) => found >= 0);
    if (index === undefined) return hideBar();
    showBar(chunks, index, boxes[index]!.bottom);
  };

  const hideBar = () => {
    if (!barEl?.contains(document.activeElement)) setBar(null);
  };

  const commentOn = (chunk: Chunk) => {
    const side = chunk.toB < chunk.fromB ? "old" : "new";
    const [first] = views;
    const state = side === "new" ? views.at(-1)?.view.state : first?.view.state;
    if (!state) return;
    if (side === "old" && first.side === "unified") {
      const doc = getOriginalDoc(state);
      const snippet = doc.sliceString(doc.line(chunk.fromA).from, doc.line(chunk.toA).to);
      return props.onComment({ side, line: chunk.fromA, endLine: chunk.toA, snippet });
    }
    const [from, to] = side === "old" ? [chunk.fromA, chunk.toA] : [chunk.fromB, chunk.toB];
    props.onComment(targetFrom(state, side, from, to));
  };

  let scroller: Element | null = null;
  let frame: { index: number; dom: HTMLElement } | null = null;
  let landing: { until: number; top(): number | null } | null = null;

  const place = (chunk: Chunk) => {
    const boxes = views.flatMap(({ view, side }) => edges(view, side, chunk) ?? []);
    if (!boxes.length || !scroller) return null;
    const top = Math.min(...boxes.map((box) => box.top)) + scroller.scrollTop;
    return { top, bottom: Math.max(...boxes.map((box) => box.bottom)) + scroller.scrollTop };
  };

  /** Puts the frame and a jump that just happened where the lines are by now. */
  const settle = () => {
    if (!scroller || gone) return;
    const chunk = frame && allChunks()[frame.index];
    const box = chunk && place(chunk);
    if (frame && box) {
      frame.dom.style.top = `${box.top}px`;
      frame.dom.style.height = `${box.bottom - box.top}px`;
    }
    const top = landing && Date.now() < landing.until ? landing.top() : null;
    if (top !== null) scroller.scrollTop = top - scroller.clientHeight / 3;
  };

  const land = (top: () => number | null) => {
    landing = { until: Date.now() + SETTLE_MS, top };
    settle();
    requestAnimationFrame(settle);
  };

  const frameChange = (index: number) => {
    if (!frame) {
      const dom = document.createElement("div");
      dom.className = "merge-frame";
      dom.setAttribute("aria-hidden", "true");
      scroller?.append(dom);
      frame = { index, dom };
    }
    frame.index = index;
    settle();
  };

  /** Opens the folded lines a comment sits in, on both sides. */
  const unfold = (line: number, on: CommentSide) => {
    const chunks = allChunks();
    const gap = chunks.filter((chunk) => (on === "old" ? chunk.toA : chunk.toB) < line).length;
    const before = chunks[gap - 1];
    for (const { view, side } of views) {
      const end = before && (side === "old" ? before.toA : before.toB);
      const from = end === undefined ? 1 : end + 1 + COLLAPSE.margin;
      if (from > view.state.doc.lines) continue;
      view.dispatch({ effects: uncollapseUnchanged.of(view.state.doc.line(from).from) });
    }
  };

  const handle: DiffHandle = {
    count: () => allChunks().length,
    go(index) {
      setBar(null);
      frameChange(index);
      land(() => {
        const chunk = allChunks()[index];
        return (chunk && place(chunk)?.top) ?? null;
      });
    },
    comment(index) {
      const chunk = allChunks()[index];
      if (chunk) commentOn(chunk);
    },
    toThread(key) {
      const thread = props.threads.find((one) => threadKey(one) === key);
      const side = thread && threadSide(thread);
      const at = views.find((one) => one.side === "unified" || one.side === side);
      if (!thread || !side || !at) return;
      const line =
        at.side === "unified" && side === "old" ? newLineFor(threadLine(thread), allChunks()) : threadLine(thread);
      unfold(line, at.side === "old" ? "old" : "new");
      land(() => {
        const doc = at.view.state.doc;
        const block = at.view.lineBlockAt(doc.line(clampLine(line, doc.lines)).from);
        return at.view.documentTop - host.getBoundingClientRect().top + block.top + scroller!.scrollTop;
      });
    },
  };

  const placeThreads = () => {
    const chunks = pairChunks();
    for (const { view, side } of views) {
      const placed = props.threads.flatMap((thread): Placed[] => {
        const on = threadSide(thread);
        const line = threadLine(thread);
        if (side === "unified") {
          return [
            {
              line: on === "new" ? line : newLineFor(line, lineChunks(view.state, getOriginalDoc(view.state))),
              thread,
            },
          ];
        }
        if (on === side) return [{ line, thread }];
        const paired = pairedLine(line, on, chunks);
        return paired === null ? [] : [{ line: paired, thread, ghost: true }];
      });
      view.dispatch({ effects: setThreads.of(placed) });
    }
  };

  onMount(() => {
    if (props.layout === "split") {
      const merge = new MergeView({
        a: { doc: props.before, extensions: [base("old"), EditorView.lineWrapping] },
        b: { doc: props.after, extensions: [base("new"), EditorView.lineWrapping] },
        parent: host,
        gutter: false,
        highlightChanges: true,
        collapseUnchanged: COLLAPSE,
      });
      views = [
        { view: merge.a, side: "old" },
        { view: merge.b, side: "new" },
      ];
      pairChunks = () => lineChunks(merge.b.state, merge.a.state.doc);
      remeasure = () => merge.reconfigure({});
      destroy = () => merge.destroy();
    } else {
      const view = new EditorView({
        parent: host,
        state: EditorState.create({
          doc: props.after,
          extensions: [
            base("new"),
            unifiedMergeView({
              original: props.before,
              gutter: false,
              highlightChanges: true,
              mergeControls: false,
              collapseUnchanged: COLLAPSE,
            }),
          ],
        }),
      });
      views = [{ view, side: "unified" }];
      destroy = () => view.destroy();
    }

    scroller = props.layout === "split" ? host.querySelector(".cm-mergeView") : views[0].view.scrollDOM;
    if (leftAt.path === props.path && Date.now() - leftAt.at < SAME_PLACE_MS) {
      const { top } = leftAt;
      requestAnimationFrame(() => scroller?.scrollTo({ top }));
    }
    scroller?.addEventListener("scroll", () => setBar(null), { passive: true });
    for (const type of ["wheel", "pointerdown"])
      scroller?.addEventListener(type, () => (landing = null), { passive: true });
    onCleanup(() => {
      leftAt = { path: props.path, top: scroller?.scrollTop ?? 0, at: Date.now() };
    });

    const description = LanguageDescription.matchFilename(languages, props.path);
    void description?.load().then((support) => {
      if (gone) return;
      for (const { view } of views) view.dispatch({ effects: language.reconfigure(support) });
    });
  });

  createEffect(() => {
    void props.threads;
    placeThreads();
  });

  onMount(() => {
    props.nav?.attach(handle);
    onCleanup(() => props.nav?.detach(handle));
  });

  createEffect(() => {
    void props.discard?.lines;
    setBar(null);
  });

  onCleanup(() => {
    gone = true;
    destroy();
  });

  return (
    <div class="merge-diff" classList={{ unified: props.layout === "unified" }}>
      <Show when={props.layout === "split"}>
        <div class="merge-labels" aria-hidden="true">
          <span>{props.beforeLabel}</span>
          <span>{props.afterLabel}</span>
        </div>
      </Show>
      <div class="merge-area" onMouseMove={showBarUnder} onMouseLeave={hideBar}>
        <div class="merge-host" ref={host} />
        <Show when={bar()}>
          {(shown) => (
            <div class="merge-bar" ref={barEl} style={{ top: `${shown().top}px` }}>
              <span>
                Change {shown().number} of {shown().of}
              </span>
              <button
                type="button"
                disabled={!!props.discard?.offReason}
                data-tip={props.discard?.offReason ?? "Back to how the last commit has it"}
                onClick={() => props.discard?.run(newLines(shown().chunk))}
              >
                Discard
              </button>
              <button type="button" onClick={() => commentOn(shown().chunk)}>
                Comment
              </button>
            </div>
          )}
        </Show>
      </div>
    </div>
  );
}
