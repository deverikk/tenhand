import { MergeView, unifiedMergeView } from "@codemirror/merge";
import { LanguageDescription, syntaxHighlighting } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import { EditorView, lineNumbers } from "@codemirror/view";
import { classHighlighter } from "@lezer/highlight";
import { onCleanup, onMount, Show } from "solid-js";
import type { DiffLayout } from "./review";
import "./MergeDiff.css";

const COLLAPSE = { margin: 3, minSize: 6 };

function shared(language: Compartment): Extension[] {
  return [
    EditorState.readOnly.of(true),
    EditorView.editable.of(false),
    EditorState.phrases.of({ "$ unchanged lines": "Show $ unchanged lines" }),
    lineNumbers(),
    syntaxHighlighting(classHighlighter),
    language.of([]),
  ];
}

export function MergeDiff(props: {
  path: string;
  before: string;
  after: string;
  layout: DiffLayout;
  beforeLabel: string;
  afterLabel: string;
}) {
  let host!: HTMLDivElement;
  const language = new Compartment();
  let views: EditorView[] = [];
  let destroy = () => {};
  let gone = false;

  onMount(() => {
    if (props.layout === "split") {
      const merge = new MergeView({
        a: { doc: props.before, extensions: [shared(language), EditorView.lineWrapping] },
        b: { doc: props.after, extensions: [shared(language), EditorView.lineWrapping] },
        parent: host,
        gutter: false,
        highlightChanges: true,
        collapseUnchanged: COLLAPSE,
      });
      views = [merge.a, merge.b];
      destroy = () => merge.destroy();
    } else {
      const view = new EditorView({
        parent: host,
        state: EditorState.create({
          doc: props.after,
          extensions: [
            ...shared(language),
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
      views = [view];
      destroy = () => view.destroy();
    }

    const description = LanguageDescription.matchFilename(languages, props.path);
    void description?.load().then((support) => {
      if (gone) return;
      for (const view of views) view.dispatch({ effects: language.reconfigure(support) });
    });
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
      <div class="merge-host" ref={host} />
    </div>
  );
}
