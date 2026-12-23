import { EditorState, StateEffect, StateField, type Range } from "@codemirror/state";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";
import { createEffect, createMemo, createSignal, on, onCleanup, onMount, Show } from "solid-js";
import type { PaneProps } from "../../core";
import { EmptyState } from "../../ui/EmptyState";
import { createTicking } from "../../ui/ticking";
import { CopyButton } from "./CopyButton";
import { canStopTask, runningFor, taskNote, type BackgroundTask } from "./backgroundTasks";
import { stopTask } from "./BackgroundRows";
import { current } from "./current";
import { findMatches } from "./findMatches";
import { runs } from "./runs";
import { shownOutputs, type ShownOutput } from "./shownOutput";
import { outputChange } from "./outputChange";
import { followOutput } from "./taskOutputs";
import { terminalLines, terminalSpans, type TerminalSpan } from "./terminalText";
import "./FilePane.css";
import "./OutputPane.css";

export function TerminalIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2 3.5h12v9H2z M4.5 6.5 6.5 8l-2 1.5 M8 10h3" />
    </svg>
  );
}

interface Found {
  starts: number[];
  length: number;
  at: number;
}

const setFound = StateEffect.define<Found>();
const foundMark = Decoration.mark({ class: "output-found" });
const currentMark = Decoration.mark({ class: "output-found current" });

const foundMarks = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(marks, tr) {
    for (const effect of tr.effects) {
      if (!effect.is(setFound)) continue;
      const { starts, length, at } = effect.value;
      return Decoration.set(starts.map((from, i) => (i === at ? currentMark : foundMark).range(from, from + length)));
    }
    return marks;
  },
  provide: (field) => EditorView.decorations.from(field),
});

const setColors = StateEffect.define<DecorationSet>();

const colored = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(colors, tr) {
    for (const effect of tr.effects) if (effect.is(setColors)) return effect.value;
    return colors.map(tr.changes);
  },
  provide: (field) => EditorView.decorations.from(field),
});

function colorsOf(spans: TerminalSpan[]): DecorationSet {
  const colors: Range<Decoration>[] = [];
  let from = 0;
  for (const span of spans) {
    if (span.style) colors.push(Decoration.mark({ class: span.style }).range(from, from + span.text.length));
    from += span.text.length;
  }
  return Decoration.set(colors);
}

const MOST_BYTES = 256 * 1024;
const NEAR_BOTTOM = 24;

function TaskState(props: { sessionId: string; task: BackgroundTask }) {
  const now = createTicking();
  return (
    <>
      <span class="output-count">{taskNote(props.task, now()) || runningFor(props.task, now())}</span>
      <Show when={props.task.status === "running"}>
        <button
          type="button"
          class="link-card-button"
          disabled={!canStopTask(props.task, now())}
          onClick={() => stopTask(props.sessionId, props.task)}
        >
          Stop
        </button>
      </Show>
    </>
  );
}

function Output(props: { output: ShownOutput; sessionId: string }) {
  let host!: HTMLDivElement;
  let find!: HTMLInputElement;
  const [query, setQuery] = createSignal("");
  const [at, setAt] = createSignal(0);

  const [unseen, setUnseen] = createSignal(0);
  let view: EditorView | undefined;

  const task = createMemo(() => runs.get(props.sessionId)?.tasks.find(({ id }) => id === props.output.task));
  const live = props.output.task
    ? followOutput(props.sessionId, props.output.task, MOST_BYTES, () => task()?.status === "running")
    : undefined;
  const spans = createMemo(() =>
    terminalSpans(terminalLines(live ? (live()?.text ?? "") : props.output.text).join("\n")),
  );
  const text = createMemo(() =>
    spans()
      .map((span) => span.text)
      .join(""),
  );
  const starts = createMemo(() => findMatches(text(), query()));
  createEffect(() => {
    const ended = task();
    if (ended && ended.status !== "running") runs.putAwayTask(props.sessionId, ended.id);
  });

  const toEnd = () => {
    setUnseen(0);
    view?.dispatch({ effects: EditorView.scrollIntoView(view.state.doc.length, { y: "end" }) });
  };
  const atEnd = ({ scrollDOM }: EditorView) =>
    scrollDOM.scrollHeight - scrollDOM.scrollTop - scrollDOM.clientHeight < NEAR_BOTTOM;
  const update = (next: string) => {
    if (!view) return;
    const follows = atEnd(view);
    const { dropped, kept, insert, added } = outputChange(view.state.doc.toString(), next);
    view.dispatch({
      changes: [
        { from: 0, to: dropped },
        { from: kept, to: view.state.doc.length, insert },
      ],
      effects: setColors.of(colorsOf(spans())),
    });
    if (follows) toEnd();
    else setUnseen((count) => count + Math.max(0, added));
  };
  const step = (by: number) => setAt((now) => (starts().length ? (now + by + starts().length) % starts().length : 0));

  onMount(() => {
    const editor = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: text(),
        extensions: [
          EditorState.readOnly.of(true),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ "aria-label": props.output.title }),
          colored.init(() => colorsOf(spans())),
          EditorView.domEventHandlers({ scroll: (_, shown) => void (atEnd(shown) && setUnseen(0)) }),
          foundMarks,
        ],
      }),
    });
    view = editor;
    onCleanup(() => editor.destroy());
    createEffect(on(text, update, { defer: true }));
    // A pane that just opened has no height until the next frame.
    const frame = requestAnimationFrame(() => {
      editor.focus();
      toEnd();
    });
    onCleanup(() => cancelAnimationFrame(frame));

    createEffect(
      on(
        [starts, at],
        ([found, index]) => {
          const target = found[index];
          editor.dispatch({
            effects: [
              setFound.of({ starts: found, length: query().length, at: index }),
              ...(target === undefined ? [] : [EditorView.scrollIntoView(target, { y: "center" })]),
            ],
          });
        },
        { defer: true },
      ),
    );
  });

  return (
    <div
      class="file-pane output-pane"
      onKeyDown={(e) => {
        if (!e.ctrlKey || e.key.toLowerCase() !== "f") return;
        e.preventDefault();
        find.select();
      }}
    >
      <div class="file-bar">
        <TerminalIcon />
        <b>{props.output.title}</b>
        <span class="file-folder" />
        <Show when={task()}>{(found) => <TaskState sessionId={props.sessionId} task={found()} />}</Show>
        <input
          ref={find}
          class="output-find"
          type="search"
          placeholder="Find"
          aria-label="Find in the output"
          value={query()}
          onInput={(e) => {
            setAt(0);
            setQuery(e.currentTarget.value);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              step(e.shiftKey ? -1 : 1);
            } else if (e.key === "Escape" && query()) {
              e.preventDefault();
              e.stopPropagation();
              setQuery("");
            }
          }}
        />
        <Show when={query()}>
          <span class="output-count" role="status">
            {starts().length ? `${(at() + 1).toLocaleString()} of ${starts().length.toLocaleString()}` : "None"}
          </span>
          <button type="button" class="link-card-button quiet" aria-label="Previous match" onClick={() => step(-1)}>
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M4 10l4-4 4 4" />
            </svg>
          </button>
          <button type="button" class="link-card-button quiet" aria-label="Next match" onClick={() => step(1)}>
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M4 6l4 4 4-4" />
            </svg>
          </button>
        </Show>
        <CopyButton copy={() => navigator.clipboard.writeText(text())} />
      </div>
      <Show when={live?.()?.cut}>
        <p class="file-note">Earlier output was cut, {text().split("\n").length.toLocaleString()} lines kept</p>
      </Show>
      <div class="file-body">
        <div class="file-code" ref={host} />
        <Show when={unseen()}>
          <button type="button" class="output-unseen" onClick={toEnd}>
            {unseen().toLocaleString()} new {unseen() === 1 ? "line" : "lines"}
          </button>
        </Show>
      </div>
    </div>
  );
}

export function OutputPane(_props: PaneProps) {
  return (
    <Show
      when={shownOutputs.get(current.id())}
      keyed
      fallback={
        <EmptyState
          class="file-empty"
          icon={<TerminalIcon />}
          title="No output open"
          body="Choose Open in a pane on a step with long output."
        />
      }
    >
      {(output) => <Output output={output} sessionId={current.id()} />}
    </Show>
  );
}
