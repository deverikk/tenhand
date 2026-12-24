import { LanguageDescription, syntaxHighlighting } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { Compartment, EditorState, RangeSet, StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView, GutterMarker, gutterLineClass, keymap, lineNumbers } from "@codemirror/view";
import { classHighlighter } from "@lezer/highlight";
import { invoke } from "@tauri-apps/api/core";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import {
  createEffect,
  createMemo,
  createResource,
  createSignal,
  Match,
  on,
  onCleanup,
  onMount,
  Show,
  Switch,
} from "solid-js";
import { events, executeCommand, workspace, type PaneProps } from "../../core";
import { EmptyState } from "../../ui/EmptyState";
import { chooseEditor, editorAction, openInEditor, type EditorProblem } from "../editor";
import { placedIn } from "./codeName";
import { composerFocus } from "./composerDraft";
import { current } from "./current";
import { MergeDiff } from "./MergeDiff";
import { baseName } from "./paths";
import { folderOf } from "./review";
import { shownFiles, type ShownFile } from "./shownFile";
import { formatSize } from "./worktrees";
import "./MergeDiff.css";
import "./FilePane.css";

interface FileView {
  kind: "text" | "image" | "other" | "missing";
  size: number;
  program: boolean;
  text: string;
  firstLine: number;
  totalLines: number;
  line: number | null;
}

export function FileIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M4 2h5l3 3v9H4z M9 2v3h3" />
    </svg>
  );
}

const InfoIcon = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <circle cx="8" cy="8" r="6" />
    <path d="M8 7.3v3.4M8 5.2v.1" />
  </svg>
);

interface Marked {
  from: number;
  to: number;
}

const setMarked = StateEffect.define<Marked | null>();
const lineMark = Decoration.line({ class: "file-line" });
const gutterMark = new (class extends GutterMarker {
  elementClass = "file-line-number";
})();

const markedLines = StateField.define<number[]>({
  create: () => [],
  update(starts, tr) {
    for (const effect of tr.effects) {
      if (!effect.is(setMarked)) continue;
      const doc = tr.state.doc;
      const range = effect.value;
      if (!range || range.from > doc.lines) return [];
      const last = Math.min(range.to, doc.lines);
      return Array.from({ length: last - range.from + 1 }, (_, i) => doc.line(range.from + i).from);
    }
    return tr.docChanged ? [] : starts;
  },
  provide: (field) => [
    EditorView.decorations.from(field, (starts) => Decoration.set(starts.map((at) => lineMark.range(at)))),
    gutterLineClass.from(field, (starts) => RangeSet.of(starts.map((at) => gutterMark.range(at)))),
  ],
});

function Code(props: { file: ShownFile; view: FileView }) {
  let host!: HTMLDivElement;
  const language = new Compartment();
  const numbers = new Compartment();
  let gone = false;

  const numbering = () => {
    const first = props.view.firstLine;
    return lineNumbers({ formatNumber: (n) => String(n + first - 1) });
  };
  const marked = (): Marked | null => {
    const { line, firstLine } = props.view;
    if (!line) return null;
    const from = line - firstLine + 1;
    const { line: asked, endLine } = props.file;
    return { from, to: from + (asked && endLine ? endLine - asked : 0) };
  };

  onMount(() => {
    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: props.view.text,
        extensions: [
          // Read-only but still focusable, so the keyboard can scroll and copy.
          EditorState.readOnly.of(true),
          EditorView.contentAttributes.of({ "aria-label": baseName(props.file.path) }),
          numbers.of(numbering()),
          syntaxHighlighting(classHighlighter),
          language.of([]),
          markedLines,
          keymap.of([{ key: "Escape", run: () => (composerFocus.request(), true) }]),
        ],
      }),
    });
    onCleanup(() => {
      gone = true;
      view.destroy();
    });

    void LanguageDescription.matchFilename(languages, baseName(props.file.path))
      ?.load()
      .then((support) => !gone && view.dispatch({ effects: language.reconfigure(support) }))
      .catch((error) => console.error("[files] could not load the highlighting", error));

    // The file is read again as Claude works; only a newly opened link moves the view.
    let scrolledFor: ShownFile | undefined;
    createEffect(() => {
      const { text } = props.view;
      const range = marked();
      const file = props.file;
      if (text !== view.state.doc.toString()) {
        view.dispatch({
          changes: { from: 0, to: view.state.doc.length, insert: text },
          effects: numbers.reconfigure(numbering()),
        });
      }
      view.dispatch({ effects: setMarked.of(range) });
      if (scrolledFor === file) return;
      scrolledFor = file;
      // A pane that just opened has no height until the next frame.
      requestAnimationFrame(() => {
        if (gone) return;
        view.focus();
        const line = view.state.doc.line(Math.min(Math.max(range?.from ?? 1, 1), view.state.doc.lines));
        view.dispatch({
          selection: { anchor: line.from },
          effects: EditorView.scrollIntoView(line.from, { y: "start", yMargin: host.clientHeight / 3 }),
        });
      });
    });
  });

  return <div class="file-code" ref={host} />;
}

function Picture(props: { path: string }) {
  const [url, setUrl] = createSignal<string>();
  const [broken, setBroken] = createSignal(false);
  const type = () => {
    const ext = props.path.split(".").at(-1)!.toLowerCase();
    return ext === "svg" ? "image/svg+xml" : `image/${ext === "jpg" ? "jpeg" : ext === "ico" ? "x-icon" : ext}`;
  };
  let gone = false;
  onMount(() => {
    invoke<ArrayBuffer>("read_picture", { path: props.path })
      .then((bytes) => !gone && setUrl(URL.createObjectURL(new Blob([bytes], { type: type() }))))
      .catch((error) => {
        console.error("[files] could not read the picture", error);
        setBroken(true);
      });
  });
  onCleanup(() => {
    gone = true;
    if (url()) URL.revokeObjectURL(url()!);
  });
  return (
    <div class="file-picture">
      <Show when={!broken()} fallback={<p>This picture couldn't be shown.</p>}>
        <Show when={url()}>
          {(src) => <img src={src()} alt={baseName(props.path)} onError={() => setBroken(true)} />}
        </Show>
      </Show>
    </div>
  );
}

function File(props: { file: ShownFile; onClose(): void }) {
  const [error, setError] = createSignal<string | null>(null);
  const [problem, setProblem] = createSignal<EditorProblem | null>(null);
  const clear = () => {
    setError(null);
    setProblem(null);
  };
  const [view, { refetch }] = createResource(
    () => props.file,
    (file) => invoke<FileView>("view_file", { path: file.path, line: file.line, remembered: file.remembered }),
  );
  // Reading the resource while it reloads would blank the pane.
  const shown = () => (view.error ? undefined : view.latest);

  const refresh = () => void refetch();
  const sub = events.on("sidecar.event", ({ payload: event }) => {
    if (event.type === "session.ended") refresh();
  });
  addEventListener("focus", refresh);
  onCleanup(() => {
    sub.dispose();
    removeEventListener("focus", refresh);
  });
  createEffect(on(() => props.file, clear, { defer: true }));

  const run = (action: Promise<unknown>) => {
    clear();
    void action.catch((reason) => setError(String(reason)));
  };
  const edit = async (useDefault = false) => {
    const { path, line, remembered } = props.file;
    setProblem(await openInEditor({ path, line, remembered }, useDefault));
  };
  const name = () => baseName(props.file.path);
  const folder = () => (props.file.outside ? props.file.path.slice(0, -name().length - 1) : folderOf(props.file.shown));
  const [comparing, setComparing] = createSignal(false);
  createEffect(
    on(
      () => props.file,
      (file) => void setComparing(!!file.code),
    ),
  );
  const compared = createMemo(() => {
    const found = shown();
    const { code } = props.file;
    if (!comparing() || !code || found?.kind !== "text") return null;
    if (found.text.split("\n").length < found.totalLines) return { reason: "This file is too large to compare" };
    const placed = placedIn(found.text, code);
    if (placed === null) return { reason: "Nothing in this code matches the file" };
    const before = found.text.replaceAll("\r\n", "\n");
    return placed === before ? { reason: "The file already has this code" } : { before, after: placed };
  });
  const diff = () => {
    const made = compared();
    return made && made.after !== undefined ? { before: made.before, after: made.after } : null;
  };
  const note = () => {
    const made = compared();
    if (made) return made.reason ?? "What the code leaves out before and after it stays as it is";
    const found = shown();
    if (found?.kind !== "text") return null;
    const { line } = props.file;
    if (line && found.line && line !== found.line) return `Line ${line} is now line ${found.line}`;
    const count = found.text.split("\n").length;
    if (count >= found.totalLines) return null;
    const lines = `${found.firstLine.toLocaleString()} to ${(found.firstLine + count - 1).toLocaleString()}`;
    return `Large file, showing lines ${lines} of ${found.totalLines.toLocaleString()}`;
  };
  const typeName = () => {
    const dot = name().lastIndexOf(".");
    return dot > 0
      ? `${name()
          .slice(dot + 1)
          .toUpperCase()} files`
      : "this file";
  };

  return (
    <div class="file-pane">
      <div class="file-bar">
        <FileIcon />
        <b>{name()}</b>
        <span class="file-folder" data-tip={props.file.path}>
          {folder()}
        </span>
        <Show when={props.file.code}>
          <button
            type="button"
            class="link-card-button quiet"
            aria-pressed={comparing()}
            onClick={() => setComparing(!comparing())}
          >
            {comparing() ? "Show the file" : "Compare"}
          </button>
        </Show>
        <Show when={!props.file.outside}>
          <button
            type="button"
            class="link-card-button quiet"
            onClick={() => run(executeCommand("session.review", { path: props.file.shown }))}
          >
            Diff
          </button>
        </Show>
        <Show when={shown()?.kind === "text"}>
          <button type="button" class="link-card-button quiet" onClick={() => run(edit())}>
            {editorAction()}
          </button>
        </Show>
        <button type="button" class="link-card-button quiet" aria-label="Close file" onClick={() => props.onClose()}>
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
          </svg>
        </button>
      </div>
      <Show when={error()}>
        {(text) => (
          <div class="file-note" role="alert">
            <InfoIcon />
            <span>{text()}</span>
            <button type="button" class="link-card-button quiet" onClick={() => run(revealItemInDir(props.file.path))}>
              Show in File Explorer
            </button>
          </div>
        )}
      </Show>
      <Show when={problem()}>
        {(found) => (
          <div class="file-note file-problem" role="alert">
            <InfoIcon />
            <span>
              <b>{found().title}</b> {found().body}
            </span>
            <Show
              when={found().kind === "gone"}
              fallback={
                <button
                  type="button"
                  class="link-card-button quiet"
                  onClick={() => run(revealItemInDir(props.file.path))}
                >
                  Show in File Explorer
                </button>
              }
            >
              <button type="button" class="link-card-button quiet" onClick={() => run(edit(true))}>
                Use default app once
              </button>
            </Show>
            <button type="button" class="link-card-button primary" onClick={chooseEditor}>
              Choose an editor
            </button>
          </div>
        )}
      </Show>
      <Show when={note()}>
        {(text) => (
          <div class="file-note" role="status">
            <InfoIcon />
            {text()}
          </div>
        )}
      </Show>
      <div class="file-body">
        <Switch>
          <Match when={view.error}>
            <EmptyState
              class="file-empty"
              icon={<FileIcon />}
              title="Couldn't read this file"
              body={String(view.error)}
            />
          </Match>
          <Match when={diff()} keyed>
            {(made) => (
              <MergeDiff
                path={props.file.path}
                before={made.before}
                after={made.after}
                layout="unified"
                beforeLabel="The file"
                afterLabel="Claude's code"
                threads={[]}
                showThread={() => null}
                onComment={() => {}}
              />
            )}
          </Match>
          <Match when={shown()?.kind === "text"}>
            <Show when={props.file.path} keyed>
              <Code file={props.file} view={shown()!} />
            </Show>
          </Match>
          <Match when={shown()?.kind === "image"}>
            <Show when={props.file.path} keyed>
              {(path) => <Picture path={path} />}
            </Show>
          </Match>
          <Match when={shown()?.kind === "missing"}>
            <EmptyState
              class="file-empty"
              icon={<FileIcon />}
              title={`${name()} isn't there any more`}
              body="It was deleted or moved since you opened it."
            />
          </Match>
          <Match when={shown()?.kind === "other"}>
            <EmptyState
              class="file-empty"
              icon={<FileIcon />}
              title={`No preview for ${typeName()}`}
              body={`${name()} · ${formatSize(shown()!.size)}`}
              action={
                <Show
                  when={!shown()!.program}
                  fallback={
                    <button
                      type="button"
                      class="empty-state-button"
                      onClick={() => run(revealItemInDir(props.file.path))}
                    >
                      Show in File Explorer
                    </button>
                  }
                >
                  <button type="button" class="empty-state-button" onClick={() => run(edit(true))}>
                    Open in default app
                  </button>
                </Show>
              }
            />
          </Match>
        </Switch>
      </div>
    </div>
  );
}

/** Shows a file a reply links to, for reading. */
export function FilePane(props: PaneProps) {
  const file = () => (current.onPage() ? null : shownFiles.get(current.id()));
  createEffect(() => {
    const title = file() ? baseName(file()!.path) : "File";
    // The tab isn't listening yet while the pane is being created.
    queueMicrotask(() => props.setTitle(title));
  });
  return (
    <Show
      when={file()}
      fallback={
        <EmptyState
          class="file-empty"
          icon={<FileIcon />}
          title="No file open"
          body="Click a file in one of Claude's replies to read it here."
        />
      }
    >
      {(shown) => (
        <File
          file={shown()}
          onClose={() => {
            shownFiles.close(current.id());
            workspace.close("file");
            composerFocus.request();
          }}
        />
      )}
    </Show>
  );
}
