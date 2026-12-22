import { EditorState, StateEffect, StateField, type Range } from "@codemirror/state";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";
import { createEffect, createMemo, createSignal, on, onCleanup, onMount, Show } from "solid-js";
import type { PaneProps } from "../../core";
import { EmptyState } from "../../ui/EmptyState";
import { CopyButton } from "./CopyButton";
import { current } from "./current";
import { findMatches } from "./findMatches";
import { shownOutputs, type ShownOutput } from "./shownOutput";
import { terminalLines, terminalSpans } from "./terminalText";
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

function Output(props: { output: ShownOutput }) {
  let host!: HTMLDivElement;
  let find!: HTMLInputElement;
  const [query, setQuery] = createSignal("");
  const [at, setAt] = createSignal(0);

  const spans = terminalSpans(terminalLines(props.output.text).join("\n"));
  const text = spans.map((span) => span.text).join("");
  const starts = createMemo(() => findMatches(text, query()));
  const step = (by: number) => setAt((now) => (starts().length ? (now + by + starts().length) % starts().length : 0));

  onMount(() => {
    const colors: Range<Decoration>[] = [];
    let from = 0;
    for (const span of spans) {
      if (span.style) colors.push(Decoration.mark({ class: span.style }).range(from, from + span.text.length));
      from += span.text.length;
    }
    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: text,
        extensions: [
          EditorState.readOnly.of(true),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ "aria-label": props.output.title }),
          EditorView.decorations.of(Decoration.set(colors)),
          foundMarks,
        ],
      }),
    });
    onCleanup(() => view.destroy());
    // A pane that just opened has no height until the next frame.
    const frame = requestAnimationFrame(() => {
      view.focus();
      view.dispatch({ effects: EditorView.scrollIntoView(view.state.doc.length, { y: "end" }) });
    });
    onCleanup(() => cancelAnimationFrame(frame));

    createEffect(
      on(
        [starts, at],
        ([found, index]) => {
          const target = found[index];
          view.dispatch({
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
        <CopyButton copy={() => navigator.clipboard.writeText(text)} />
      </div>
      <div class="file-body">
        <div class="file-code" ref={host} />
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
      {(output) => <Output output={output} />}
    </Show>
  );
}
